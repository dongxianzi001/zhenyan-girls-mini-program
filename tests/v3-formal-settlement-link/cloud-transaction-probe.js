// Deploy separately from business functions. All records live in a TEST-only,
// ADMINONLY collection and never enter the business wallet or order collections.
const { createHash } = require("node:crypto");
const cloud = require("wx-server-sdk");
const { isTestRuntime } = require("./_shared/test-runtime");
const { deriveFormalDirectSource } = require("./_shared/v3-formal-direct-source");
const { formalItemHash } = require("./_shared/v3-formal-settlement-link");
const { postFormalDirectSettlementItem } = require("./_shared/v3-formal-wallet-credit");
const { createFormalWithdrawRequest, advanceFormalWithdraw } = require("./_shared/withdraw-service");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const real = cloud.database();
const collectionName = "v3DbFlowTest_c00e3f59fdd1";
const probe = "formal_withdraw_probe_20261119_r1";
const formal = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const hash = (value) => createHash("sha256").update(value).digest("hex");

function sample() {
  const baseline = "V3-BUSINESS-BASELINE-20261031-REV2";
  const shippedAt = new Date("2026-10-20T13:00:00Z");
  const receivedAt = new Date("2026-10-27T13:00:00Z");
  const completedAt = new Date("2026-10-28T00:00:00Z");
  const orderId = "probe-order";
  const buyer = { ...formal, _id: "V3_MEMBER:probe-buyer", userId: "probe-buyer", referrerMemberId: "V3_MEMBER:probe-beneficiary" };
  const beneficiary = { ...formal, _id: buyer.referrerMemberId, userId: "probe-beneficiary" };
  const identity = (member) => ({ ...formal, _id: `INITIAL_MEMBER:${member.userId}`, userId: member.userId,
    memberId: member._id, type: "INITIAL_MEMBER", level: "MEMBER", effectiveAt: shippedAt });
  const buyerIdentity = identity(buyer), beneficiaryIdentity = identity(beneficiary);
  const relation = { ...formal, _id: `V3_RELATION:${buyer._id}`, memberId: buyer._id,
    referrerMemberId: beneficiary._id, boundAt: receivedAt, sourceOrderId: orderId };
  const transactionNo = "PROBE-NONBANK-20261119";
  const transactionHash = hash(transactionNo);
  const payment = { ...formal, _id: `V3_FORMAL_PAYMENT:${orderId}`, orderId, status: "CONFIRMED", amountFen: 90000,
    confirmedBy: "probe-admin", confirmedAt: shippedAt, transactionHash, claimId: `PAYMENT_TX:${transactionHash}`, reviewVersion: hash(probe) };
  const order = { ...formal, _id: orderId, economicDomain: "V3", businessBaseline: baseline, status: "RECEIVED", packageCode: "MASK",
    buyerMemberId: buyer._id, buyerUserId: buyer.userId, goodsAmountFen: 90000, payAmountFen: 90000, freightFen: 0,
    items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 2, subtotalFen: 90000 }], rewardConfigSnapshot: { directEligible: true },
    thirdPartyTransactionNoNormalized: transactionNo, paidAt: shippedAt, shippedAt, receivedAt,
    paymentReview: { status: "CONFIRMED", evidenceId: payment._id, confirmedBy: payment.confirmedBy,
      confirmedAt: payment.confirmedAt, reviewVersion: payment.reviewVersion } };
  const event = { ...formal, _id: `ORDER_RECEIVED:${orderId}`, type: "ORDER_RECEIVED", orderId, baseline, packageCode: "MASK",
    amountFen: order.payAmountFen, receivedAt, buyerMemberId: buyer._id, buyerUserId: buyer.userId,
    ancestorMemberIds: [beneficiary._id], rewardConfigSnapshot: order.rewardConfigSnapshot };
  const source = deriveFormalDirectSource({ order, event, payment, buyer, buyerIdentity, beneficiary, beneficiaryIdentity, relation });
  check(source?.amountFen === 18000, "PROBE_FIXTURE_INVALID");
  const run = { ...formal, _id: "probe-week", settlementDate: "2026-10-28", status: "SETTLEMENT_COMPLETE", completedAt,
    snapshotVerified: true, snapshotDigest: hash("probe-week"), itemCount: 1, nextIndex: 1 };
  const item = { ...formal, _id: "probe-item", runId: run._id, index: 0, type: "DIRECT", ruleVersion: "V3_FINANCE_20261013_1",
    rewardId: `V3_FORMAL_DIRECT:${event._id}`, sourceId: event._id, sourceEvidenceHash: source.evidenceHash,
    beneficiaryMemberId: beneficiary._id, amountFen: source.amountFen };
  item.itemHash = formalItemHash(item, run.snapshotDigest);
  run.itemHashes = [item.itemHash];
  return { v3FormalSettlementRuns: [run], v3FormalSettlementItems: [item], v3EconomicEvents: [event],
    orders: [order], v3FormalPaymentEvidence: [payment], v3EconomicMembers: [buyer, beneficiary],
    v3InitialMemberIdentities: [buyerIdentity, beneficiaryIdentity], v3ReferralRelations: [relation],
    users: [{ _id: beneficiary.userId }], systemSettings: [{ ...formal, _id: "V3_FORMAL_WITHDRAW_RULES", enabled: true }] };
}

const inputs = sample();
const mutable = new Set(["v3FormalSettlementCredits", "v3FormalWallets", "v3FormalWalletEntries",
  "v3FormalWithdrawRequests", "v3FormalWithdrawAudit", "v3FormalWithdrawPaymentRefs"]);

function check(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

function isolatedCollection(base, name, fault) {
  check(Object.hasOwn(inputs, name) || mutable.has(name), "PROBE_COLLECTION_DENIED");
  const collection = base.collection(collectionName);
  const idFor = (id) => {
    check(typeof id === "string" && id.length > 0, "PROBE_KEY_REQUIRED");
    return "zwp_" + hash(JSON.stringify([probe, name, id])).slice(0, 40);
  };
  return {
    where(filter) {
      check(Object.keys(filter).length === 1 && Object.hasOwn(filter, "_id"), "PROBE_KEY_REQUIRED");
      return { limit: () => ({ async get() {
        if (Object.hasOwn(inputs, name)) {
          const fixture = inputs[name].find((row) => row._id === filter._id);
          const row = fixture && structuredClone(fixture);
          if (row && fault === "test-referral" && name === "v3ReferralRelations") row.isTestData = true;
          if (row && fault === "test-withdraw-rules" && name === "systemSettings") row.isTestData = true;
          return { data: row ? [row] : [] };
        }
        const result = await collection.where({ _id: idFor(filter._id), probe }).limit(1).get();
        return { data: result.data.map((row) => row.record) };
      } }) };
    },
    add({ data }) {
      check(mutable.has(name), "PROBE_WRITE_DENIED");
      return collection.add({ data: { _id: idFor(data._id), probe, record: data } });
    },
    doc(id) {
      check(mutable.has(name), "PROBE_WRITE_DENIED");
      return { update({ data }) {
        check(fault !== "wallet-update" || name !== "v3FormalWallets", "PROBE_WALLET_UPDATE_REJECTED");
        const fields = Object.fromEntries(Object.entries(data).map(([key, value]) => [`record.${key}`, value]));
        return collection.doc(idFor(id)).update({ data: fields });
      } };
    }
  };
}

function isolatedDb(fault) {
  return { serverDate: () => real.serverDate(), collection: (name) => isolatedCollection(real, name, fault),
    runTransaction: (fn) => real.runTransaction((tx) => fn({ collection: (name) => isolatedCollection(tx, name, fault) })) };
}

async function expectError(action, code) {
  try { await action(); } catch (error) {
    if (error.code === code) return;
    throw error;
  }
  check(false, "PROBE_EXPECTED_REJECTION");
}

async function verify() {
  const post = (db) => postFormalDirectSettlementItem({ db, runId: inputs.v3FormalSettlementRuns[0]._id,
    itemId: inputs.v3FormalSettlementItems[0]._id });
  await expectError(() => post(isolatedDb("test-referral")), "V3_FORMAL_CREDIT_UNVERIFIED");
  const db = isolatedDb();
  const credit = await post(db);
  check((await post(db)).created === false, "PROBE_DUPLICATE_CREDIT");
  const request = (store = db, key = "probe-request-20261119") => createFormalWithdrawRequest({ db: store, userId: "probe-beneficiary", amountFen: 10000,
    clientRequestId: key, accountInfo: { payeeName: "隔离探针", bankName: "虚拟银行",
      bankCardNo: "0000000000000000", phone: "10000000000" } });
  const rollbackKey = "probe-rollback-20261119";
  const rollbackRequestId = `V3_FORMAL_WITHDRAW:V3_MEMBER:probe-beneficiary:${rollbackKey}`;
  const read = async (name, _id) => (await db.collection(name).where({ _id }).limit(1).get()).data[0];
  const before = await read("v3FormalWallets", credit.walletId);
  const verifyRollback = before.availableBalanceFen >= 10000;
  await expectError(() => request(isolatedDb("test-withdraw-rules"), rollbackKey), "WITHDRAW_DISABLED");
  if (verifyRollback) {
    await expectError(() => request(isolatedDb("wallet-update"), rollbackKey), "PROBE_WALLET_UPDATE_REJECTED");
  }
  check(!await read("v3FormalWithdrawRequests", rollbackRequestId)
    && !await read("v3FormalWalletEntries", `V3_FORMAL_WITHDRAW_FREEZE:${rollbackRequestId}`), "PROBE_ROLLBACK_RECORD_PRESENT");
  const after = await read("v3FormalWallets", credit.walletId);
  check(before.availableBalanceFen === after.availableBalanceFen && before.frozenBalanceFen === after.frozenBalanceFen, "PROBE_ROLLBACK_BALANCE_CHANGED");
  const withdrawal = await request();
  check((await request()).created === false, "PROBE_DUPLICATE_FREEZE");
  const advance = (status, paymentInfo) => advanceFormalWithdraw({ db, withdrawId: withdrawal.requestId, status,
    operator: "probe-admin", paymentInfo });
  await advance("UNDER_REVIEW");
  await advance("APPROVED");
  await advance("PAYING");
  const saved = (await db.collection("v3FormalWithdrawRequests").where({ _id: withdrawal.requestId }).limit(1).get()).data[0];
  const payment = { paymentMethod: "隔离探针", externalPaidAt: saved.payingAt.toISOString(), externalPaidAmountFen: 10000,
    externalPaymentReference: "PROBE-VIRTUAL-BANK-20261119", evidenceRef: "PROBE-NOT-A-PAYMENT" };
  const readWallet = async () => (await db.collection("v3FormalWallets").where({ _id: credit.walletId }).limit(1).get()).data[0];
  if (saved.status === "PAYING") {
    await expectError(() => advance("PAID", { ...payment, externalPaidAmountFen: 9999 }), "V3_FORMAL_PAYMENT_AMOUNT_MISMATCH");
    const frozen = await readWallet();
    check(frozen.availableBalanceFen === 8000 && frozen.frozenBalanceFen === 10000, "PROBE_FREEZE_MISMATCH");
  }
  await advance("PAID", payment);
  check((await advance("PAID", payment)).changed === false, "PROBE_DUPLICATE_PAYMENT");
  const wallet = await readWallet();
  check(wallet.availableBalanceFen === 8000 && wallet.frozenBalanceFen === 0, "PROBE_BALANCE_MISMATCH");
  return { directFen: 18000, paidFen: 10000, availableFen: 8000, frozenFen: 0,
    rollbackStatus: verifyRollback ? "VERIFIED" : "ALREADY_PROCESSED" };
}

exports.main = async function main(_event, context = {}) {
  if (!isTestRuntime(process.env, context)) return { success: false, code: "TEST_ONLY" };
  if (process.env.V3_FORMAL_PROBE_ENABLED !== "enabled") return { success: false, code: "PROBE_DISABLED" };
  const userId = process.env.V3_FORMAL_PROBE_USER_ID;
  const openid = cloud.getWXContext().OPENID;
  if (!userId || !openid) return { success: false, code: "PROBE_DENIED" };
  const match = await real.collection("users").where({ openid }).limit(2).get();
  if (match.data.length !== 1 || match.data[0]._id !== userId) return { success: false, code: "PROBE_DENIED" };
  try { return { success: true, data: await verify() }; }
  catch (error) {
    const code = String(error?.code || "");
    return { success: false, code: /^[A-Z0-9_]{1,80}$/.test(code) ? code : "PROBE_FAILED" };
  }
};
