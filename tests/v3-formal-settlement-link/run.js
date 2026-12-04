const assert = require("assert");
const { createHash } = require("node:crypto");
const { formalItemHash, validFormalSettlementLink } = require("../../cloudfunctions/shared/v3-formal-settlement-link");
const { deriveFormalDirectSource, validFormalDirectCredit } = require("../../cloudfunctions/shared/v3-formal-direct-source");
const { scanFormalDirectWeek, prepareFormalDirectWeek } = require("../../cloudfunctions/shared/v3-formal-direct-week");
const { runFormalDirectWeek } = require("../../cloudfunctions/shared/v3-formal-direct-coordinator");
const { fixture, database } = require("../v3-weekly-source-scan/run");
const { creditFormalDirectWallet, postFormalDirectSettlementItem } = require("../../cloudfunctions/shared/v3-formal-wallet-credit");
const { createFormalWithdrawRequest, advanceFormalWithdraw } = require("../../cloudfunctions/shared/withdraw-service");

const at = new Date("2026-11-18T00:00:00Z"), digest = "a".repeat(64);
const item = { _id: "item:0", domain: "V3", fundDomain: "FORMAL", isTestData: false, runId: "run:1", index: 0,
  rewardId: "reward:1", type: "DIRECT", beneficiaryMemberId: "V3_MEMBER:u", amountFen: 10000, sourceId: "ORDER_RECEIVED:o", ruleVersion: "V3_FINANCE_20261013_1" };
item.itemHash = formalItemHash(item, digest);
const run = { _id: "run:1", domain: "V3", fundDomain: "FORMAL", isTestData: false, status: "SETTLEMENT_COMPLETE", snapshotVerified: true,
  completedAt: at, snapshotDigest: digest, itemCount: 1, nextIndex: 1, itemHashes: [item.itemHash] };
const credit = { _id: "credit:1", domain: "V3", fundDomain: "FORMAL", isTestData: false, status: "SETTLED", runId: run._id,
  itemId: item._id, rewardId: item.rewardId, type: item.type, sourceId: item.sourceId, beneficiaryMemberId: item.beneficiaryMemberId,
  amountFen: item.amountFen, ruleVersion: item.ruleVersion, itemHash: item.itemHash, settledAt: at };
const valid = () => validFormalSettlementLink({ run, item, credit });
assert.strictEqual(valid(), true);
for (const [target, key, bad] of [[run, "fundDomain", "TEST_SIMULATION"], [run, "snapshotVerified", false],
  [item, "isTestData", true], [item, "amountFen", 9999], [item, "beneficiaryMemberId", "V3_MEMBER:other"],
  [credit, "fundDomain", "TEST_SIMULATION"], [credit, "status", "PENDING"], [credit, "itemId", "other"],
  [credit, "amountFen", Number.MAX_SAFE_INTEGER + 1], [credit, "settledAt", new Date("2026-11-17T00:00:00Z")]]) {
  const previous = target[key]; target[key] = bad; assert.strictEqual(valid(), false, key); target[key] = previous;
}
assert.strictEqual(valid(), true);
console.log("Formal settlement links reject mixed, incomplete and altered records");

const { orders: [order], v3EconomicEvents: [event] } = fixture();
const formal = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
Object.assign(order, { fundDomain: "FORMAL", isTestData: false });
Object.assign(event, formal);
function attachPayment(order, ref) {
  order.thirdPartyTransactionNoNormalized = ref;
  const transactionHash = createHash("sha256").update(ref).digest("hex");
  const reviewVersion = createHash("sha256").update("declaration:" + ref).digest("hex");
  const payment = { ...formal, _id: `V3_FORMAL_PAYMENT:${order._id}`, orderId: order._id, status: "CONFIRMED",
    amountFen: order.payAmountFen, confirmedBy: "finance:1", confirmedAt: order.paidAt, transactionHash,
    claimId: `PAYMENT_TX:${transactionHash}`, reviewVersion };
  order.paymentReview = { ...order.paymentReview, confirmedBy: payment.confirmedBy, confirmedAt: payment.confirmedAt,
    evidenceId: payment._id, reviewVersion };
  return payment;
}
const payment = attachPayment(order, "FIXTURE-ORDER-REF");
const buyer = { ...formal, _id: "V3_MEMBER:b", userId: "b", referrerMemberId: "V3_MEMBER:p" };
const beneficiary = { ...formal, _id: "V3_MEMBER:p", userId: "p" };
const identityFor = (member) => ({ ...formal, _id: `INITIAL_MEMBER:${member.userId}`, userId: member.userId,
  memberId: member._id, type: "INITIAL_MEMBER", level: "MEMBER", effectiveAt: order.paidAt });
const relation = { ...formal, _id: `V3_RELATION:${buyer._id}`, memberId: buyer._id,
  referrerMemberId: beneficiary._id, boundAt: event.receivedAt, sourceOrderId: order._id };
Object.assign(item, { rewardId: `V3_FORMAL_DIRECT:${event._id}`, sourceId: event._id, beneficiaryMemberId: beneficiary._id, amountFen: 9000 });
Object.assign(run, { settlementDate: "2026-10-28", completedAt: new Date("2026-10-27T16:00:00Z") });
function seal() {
  item.itemHash = formalItemHash(item, digest);
  run.itemHashes = [item.itemHash];
  Object.assign(credit, { _id: `V3_FORMAL_CREDIT:${item.rewardId}`, rewardId: item.rewardId, sourceId: item.sourceId,
    beneficiaryMemberId: item.beneficiaryMemberId, amountFen: item.amountFen, itemHash: item.itemHash, settledAt: run.completedAt });
}
const inputs = { order, event, payment, buyer, buyerIdentity: identityFor(buyer), beneficiary,
  beneficiaryIdentity: identityFor(beneficiary), relation, run, item, credit };
item.sourceEvidenceHash = deriveFormalDirectSource(inputs).evidenceHash;
seal();
assert.strictEqual(validFormalDirectCredit(inputs), true);
for (const key of ["buyer", "buyerIdentity", "beneficiary", "beneficiaryIdentity", "relation"]) {
  const missingDomain = { ...inputs[key] };
  delete missingDomain.fundDomain;
  assert.strictEqual(deriveFormalDirectSource({ ...inputs, [key]: missingDomain }), null, key);
}
assert.strictEqual(validFormalDirectCredit({ ...inputs, payment: { ...payment, fundDomain: "TEST_SIMULATION", isTestData: true } }), false);
assert.strictEqual(validFormalDirectCredit({ ...inputs, payment: undefined }), false);
assert.strictEqual(validFormalDirectCredit({ ...inputs, payment: { ...payment, confirmedBy: "someone-else" } }), false);
assert.strictEqual(validFormalDirectCredit({ ...inputs, relation: { ...relation, referrerMemberId: buyer._id } }), false);
assert.strictEqual(validFormalDirectCredit({ ...inputs, beneficiaryIdentity: { ...inputs.beneficiaryIdentity, effectiveAt: at } }), false);
for (const key of ["buyer", "buyerIdentity", "beneficiary", "beneficiaryIdentity", "relation"]) {
  for (const simulation of [{ isTestData: true }, { fundDomain: "TEST_SIMULATION" }]) {
    assert.strictEqual(validFormalDirectCredit({ ...inputs, [key]: { ...inputs[key], ...simulation } }), false, key);
  }
}
assert.strictEqual(validFormalDirectCredit({ ...inputs, run: { ...run, completedAt: new Date("2026-10-27T15:59:59.999Z") } }), false);
item.amountFen++;
seal();
assert.strictEqual(validFormalSettlementLink({ run, item, credit }), true);
assert.strictEqual(validFormalDirectCredit(inputs), false);
console.log("Formal DIRECT credit requires confirmed payment, receipt, referral, period and a recomputed amount");

async function testWalletCredit() {
  item.amountFen--;
  seal();
  const state = {
    v3FormalSettlementCredits: [], v3FormalSettlementRuns: [run], v3FormalSettlementItems: [item],
    v3EconomicEvents: [event], orders: [order], v3FormalPaymentEvidence: [payment],
    v3EconomicMembers: [buyer, beneficiary], v3InitialMemberIdentities: [inputs.buyerIdentity, inputs.beneficiaryIdentity],
    v3ReferralRelations: [relation], v3FormalWallets: [], v3FormalWalletEntries: [],
    wallets: [{ _id: "legacy", availableBalanceFen: 40000 }], v3SimulatedWeeklyPosted: [{ _id: "simulation", amountFen: 9000 }]
  };
  const args = { db: database(state), runId: run._id, itemId: item._id };
  await assert.rejects(creditFormalDirectWallet({ db: args.db, creditId: credit._id }), { code: "V3_FORMAL_CREDIT_UNVERIFIED" });
  payment.isTestData = true;
  await assert.rejects(postFormalDirectSettlementItem(args), { code: "V3_FORMAL_CREDIT_UNVERIFIED" });
  payment.isTestData = false;
  run.snapshotVerified = false;
  await assert.rejects(postFormalDirectSettlementItem(args), { code: "V3_FORMAL_CREDIT_UNVERIFIED" });
  run.snapshotVerified = true;
  assert.strictEqual(state.v3FormalSettlementCredits.length, 0);
  assert.strictEqual(state.v3FormalWallets.length, 0);
  assert.strictEqual(state.v3FormalWalletEntries.length, 0);

  const recordedRelation = state.v3ReferralRelations[0];
  recordedRelation.isTestData = true;
  await assert.rejects(postFormalDirectSettlementItem(args), { code: "V3_FORMAL_CREDIT_UNVERIFIED" });
  delete recordedRelation.isTestData;
  await assert.rejects(postFormalDirectSettlementItem(args), { code: "V3_FORMAL_CREDIT_UNVERIFIED" });
  recordedRelation.isTestData = false;
  assert.strictEqual(state.v3FormalSettlementCredits.length, 0);
  assert.strictEqual(state.v3FormalWallets.length, 0);
  assert.strictEqual(state.v3FormalWalletEntries.length, 0);

  const failingDb = {
    ...args.db,
    runTransaction: (fn) => args.db.runTransaction((tx) => fn({ collection(name) {
      if (name === "v3FormalWallets") return { ...tx.collection(name), async add() { throw new Error("wallet write failed"); } };
      return tx.collection(name);
    } }))
  };
  await assert.rejects(postFormalDirectSettlementItem({ ...args, db: failingDb }), /wallet write failed/);
  assert.strictEqual(state.v3FormalWalletEntries.length, 0);
  assert.strictEqual(state.v3FormalSettlementCredits.length, 0);
  const posted = await postFormalDirectSettlementItem(args);
  assert.strictEqual(posted.created, true);
  assert.strictEqual(posted.creditId, credit._id);
  assert.strictEqual((await postFormalDirectSettlementItem(args)).created, false);
  assert.strictEqual((await creditFormalDirectWallet({ db: args.db, creditId: posted.creditId })).created, false);
  const otherRun = { ...run, _id: "run:2" };
  const otherItem = { ...item, _id: "item:2", runId: otherRun._id };
  state.v3FormalSettlementRuns.push(otherRun);
  state.v3FormalSettlementItems.push(otherItem);
  await assert.rejects(postFormalDirectSettlementItem({ db: args.db, runId: otherRun._id, itemId: otherItem._id }),
    { code: "V3_FORMAL_CREDIT_UNVERIFIED" });
  assert.strictEqual(state.v3FormalSettlementCredits.length, 1);
  assert.strictEqual(state.v3FormalWallets[0].availableBalanceFen, 9000);
  assert.strictEqual(state.v3FormalWalletEntries.length, 1);
  assert.deepStrictEqual(state.wallets, [{ _id: "legacy", availableBalanceFen: 40000 }]);
  assert.deepStrictEqual(state.v3SimulatedWeeklyPosted, [{ _id: "simulation", amountFen: 9000 }]);
  state.v3FormalWalletEntries[0].afterAvailableFen++;
  await assert.rejects(postFormalDirectSettlementItem(args), { code: "V3_FORMAL_WALLET_ENTRY_INVALID" });
  state.v3FormalWalletEntries.pop();
  await assert.rejects(postFormalDirectSettlementItem(args), { code: "V3_FORMAL_WALLET_ENTRY_INVALID" });
  await assert.rejects(creditFormalDirectWallet({ db: args.db, creditId: posted.creditId }), { code: "V3_FORMAL_WALLET_ENTRY_INVALID" });
  assert.strictEqual(state.v3FormalWallets[0].availableBalanceFen, 9000);
  assert.strictEqual(state.v3FormalSettlementCredits.length, 1);
  assert.strictEqual(state.v3FormalWalletEntries.length, 0);
  console.log("Formal wallet credit is isolated, atomic and idempotent");
}
async function testFormalWithdraw() {
  const source = structuredClone(inputs);
  source.order.items[0].quantity = 2;
  source.order.items[0].subtotalFen = 90000;
  source.order.goodsAmountFen = source.order.payAmountFen = source.event.amountFen = source.payment.amountFen = 90000;
  source.item.amountFen = source.credit.amountFen = 18000;
  source.item.sourceEvidenceHash = deriveFormalDirectSource(source).evidenceHash;
  source.item.itemHash = source.credit.itemHash = formalItemHash(source.item, source.run.snapshotDigest);
  source.run.itemHashes = [source.item.itemHash];
  const state = {
    users: [{ _id: "p" }], systemSettings: [{ _id: "old", key: "withdrawRules", enabled: true }],
    wallets: [{ _id: "old", userId: "p", availableBalanceFen: 500000 }],
    v3FormalWallets: [], v3FormalWithdrawRequests: [], v3FormalWalletEntries: [],
    v3FormalWithdrawAudit: [], v3FormalWithdrawPaymentRefs: [],
    v3FormalSettlementCredits: [], v3FormalSettlementRuns: [source.run], v3FormalSettlementItems: [source.item],
    v3EconomicEvents: [source.event], orders: [source.order], v3FormalPaymentEvidence: [source.payment],
    v3EconomicMembers: [source.buyer, source.beneficiary], v3InitialMemberIdentities: [source.buyerIdentity, source.beneficiaryIdentity],
    v3ReferralRelations: [source.relation]
  };
  const args = { db: database(state), userId: "p", amountFen: 10000, clientRequestId: "fixture-01",
    accountInfo: { payeeName: "测试收款人", bankName: "测试银行", bankCardNo: "000000000000", phone: "10000000000" } };
  await assert.rejects(createFormalWithdrawRequest(args), { code: "WITHDRAW_DISABLED" });
  state.systemSettings.push({ _id: "V3_FORMAL_WITHDRAW_RULES", domain: "V3", fundDomain: "FORMAL", isTestData: false, enabled: true });
  await assert.rejects(createFormalWithdrawRequest(args), { code: "INSUFFICIENT_WALLET_BALANCE" });
  await assert.rejects(createFormalWithdrawRequest({ ...args, amountFen: 9999 }), { code: "WITHDRAW_AMOUNT_TOO_SMALL" });
  await postFormalDirectSettlementItem({ db: args.db, runId: source.run._id, itemId: source.item._id });
  Object.assign(state.v3FormalWallets[0], { fundDomain: "TEST_SIMULATION", isTestData: true });
  await assert.rejects(createFormalWithdrawRequest(args), { code: "V3_FORMAL_WALLET_INVALID" });
  Object.assign(state.v3FormalWallets[0], formal);
  const failingDb = { ...args.db, runTransaction: (fn) => args.db.runTransaction((tx) => fn({ collection(name) {
    const collection = tx.collection(name);
    if (name !== "v3FormalWallets") return collection;
    return { ...collection, doc: () => ({ update: async () => ({ stats: { updated: 0 } }) }) };
  } })) };
  await assert.rejects(createFormalWithdrawRequest({ ...args, db: failingDb }), { code: "V3_FORMAL_WALLET_INVALID" });
  assert.strictEqual(state.v3FormalWithdrawRequests.length, 0);
  assert.strictEqual(state.v3FormalWalletEntries.length, 1);
  assert.strictEqual(state.v3FormalWallets[0].availableBalanceFen, 18000);
  assert.strictEqual((await createFormalWithdrawRequest(args)).created, true);
  assert.strictEqual((await createFormalWithdrawRequest(args)).created, false);
  await assert.rejects(createFormalWithdrawRequest({ ...args, amountFen: 10001 }), { code: "V3_FORMAL_WITHDRAW_REQUEST_CONFLICT" });
  await assert.rejects(createFormalWithdrawRequest({ ...args, clientRequestId: "fixture-02" }), { code: "INSUFFICIENT_WALLET_BALANCE" });
  assert.deepStrictEqual([state.v3FormalWallets[0].availableBalanceFen, state.v3FormalWallets[0].frozenBalanceFen], [8000, 10000]);
  assert.strictEqual(state.v3FormalWalletEntries.length, 2);
  assert.strictEqual(state.v3FormalWithdrawRequests.length, 1);
  assert.strictEqual(state.wallets[0].availableBalanceFen, 500000);
  const review = (withdrawId, status, details = {}) => advanceFormalWithdraw({
    db: args.db, withdrawId, status, operator: "fixture-admin", ...details
  });
  const rejectedId = state.v3FormalWithdrawRequests[0]._id;
  const freeze = state.v3FormalWalletEntries.find((row) => row.type === "WITHDRAW_FREEZE");
  freeze.afterFrozenFen--;
  await assert.rejects(createFormalWithdrawRequest(args), { code: "V3_FORMAL_WITHDRAW_INCONSISTENT" });
  await assert.rejects(review(rejectedId, "UNDER_REVIEW"), { code: "V3_FORMAL_WITHDRAW_INCONSISTENT" });
  assert.strictEqual(state.v3FormalWithdrawRequests[0].status, "PENDING");
  assert.strictEqual(state.v3FormalWithdrawAudit.length, 0);
  assert.deepStrictEqual([state.v3FormalWallets[0].availableBalanceFen, state.v3FormalWallets[0].frozenBalanceFen], [8000, 10000]);
  freeze.afterFrozenFen++;
  await assert.rejects(review(rejectedId, "APPROVED"), { code: "INVALID_WITHDRAW_STATUS" });
  await review(rejectedId, "UNDER_REVIEW");
  await review(rejectedId, "REJECTED", { remark: "核对未通过" });
  assert.strictEqual((await review(rejectedId, "REJECTED", { remark: "核对未通过" })).changed, false);
  const release = state.v3FormalWalletEntries.find((row) => row.type === "WITHDRAW_RELEASE");
  release.afterAvailableFen--;
  await assert.rejects(review(rejectedId, "REJECTED", { remark: "核对未通过" }), { code: "V3_FORMAL_WITHDRAW_INCONSISTENT" });
  release.afterAvailableFen++;
  assert.deepStrictEqual([state.v3FormalWallets[0].availableBalanceFen, state.v3FormalWallets[0].frozenBalanceFen], [18000, 0]);
  const { requestId: paidId } = await createFormalWithdrawRequest({ ...args, clientRequestId: "fixture-02" });
  await review(paidId, "UNDER_REVIEW");
  await review(paidId, "APPROVED");
  const paymentInfo = {
    paymentMethod: "银行卡", externalPaymentReference: "fixture-bank-0123",
    externalPaidAt: "2026-10-28T00:01:00Z", externalPaidAmountFen: 10000, evidenceRef: "fixture-proof-0123"
  };
  await assert.rejects(review(paidId, "PAID", { paymentInfo }), { code: "INVALID_WITHDRAW_STATUS" });
  assert.strictEqual((await review(paidId, "PAYING")).changed, true);
  assert.strictEqual((await review(paidId, "PAYING", { operator: "another-admin" })).changed, false);
  const failureState = structuredClone(state);
  const failedArgs = { db: database(failureState), withdrawId: paidId, operator: "fixture-admin" };
  await advanceFormalWithdraw({ ...failedArgs, status: "PAYMENT_FAILED", remark: "银行退回，待核对" });
  assert.strictEqual(failureState.v3FormalWithdrawRequests.find((row) => row._id === paidId).status, "PAYMENT_FAILED");
  assert.strictEqual(failureState.v3FormalWallets[0].frozenBalanceFen, 10000);
  assert.deepStrictEqual(await advanceFormalWithdraw({ ...failedArgs, status: "PAYING" }),
    { changed: false, requestId: paidId, status: "PAYMENT_FAILED" });
  await assert.rejects(review(paidId, "PAID", { paymentInfo: { ...paymentInfo, evidenceRef: "" } }), { code: "INVALID_PAYMENT_EVIDENCE" });
  await assert.rejects(review(paidId, "PAID", { paymentInfo: { ...paymentInfo, externalPaidAmountFen: 9999 } }), { code: "V3_FORMAL_PAYMENT_AMOUNT_MISMATCH" });
  const paidFreeze = state.v3FormalWalletEntries.find((row) => row.type === "WITHDRAW_FREEZE" && row.requestId === paidId);
  paidFreeze.afterAvailableFen++;
  await assert.rejects(review(paidId, "PAID", { paymentInfo }), { code: "V3_FORMAL_WITHDRAW_INCONSISTENT" });
  assert.strictEqual(state.v3FormalWithdrawPaymentRefs.length, 0);
  paidFreeze.afterAvailableFen--;
  await assert.rejects(review(paidId, "PAID", { db: failingDb, paymentInfo }), { code: "V3_FORMAL_WALLET_INVALID" });
  assert.strictEqual(state.v3FormalWithdrawPaymentRefs.length, 0);
  assert.strictEqual(state.v3FormalWithdrawRequests.find((row) => row._id === paidId).status, "PAYING");
  const occupiedRef = createHash("sha256").update(paymentInfo.externalPaymentReference).digest("hex");
  state.v3FormalWithdrawPaymentRefs.push({ _id: `V3_FORMAL_PAYMENT_REF:${occupiedRef}`, requestId: "another-request" });
  await assert.rejects(review(paidId, "PAID", { paymentInfo }), { code: "V3_FORMAL_PAYMENT_CONFLICT" });
  assert.strictEqual(state.v3FormalWallets[0].frozenBalanceFen, 10000);
  state.v3FormalWithdrawPaymentRefs.pop();
  await review(paidId, "PAID", { paymentInfo });
  assert.strictEqual(state.v3FormalWithdrawAudit.find((row) => row.toStatus === "PAID").externalPaidAmountFen, 10000);
  assert.strictEqual((await review(paidId, "PAID", { paymentInfo })).changed, false);
  await assert.rejects(review(paidId, "PAID", { paymentInfo: { ...paymentInfo, evidenceRef: "different-proof" } }), { code: "V3_FORMAL_PAYMENT_CONFLICT" });
  const paidEntryIndex = state.v3FormalWalletEntries.findIndex((row) => row.type === "WITHDRAW_COMPLETE");
  const [paidEntry] = state.v3FormalWalletEntries.splice(paidEntryIndex, 1);
  await assert.rejects(review(paidId, "PAID", { paymentInfo }), { code: "V3_FORMAL_WITHDRAW_INCONSISTENT" });
  assert.strictEqual(state.v3FormalWalletEntries.some((row) => row.type === "WITHDRAW_COMPLETE"), false);
  state.v3FormalWalletEntries.splice(paidEntryIndex, 0, paidEntry);
  assert.deepStrictEqual([state.v3FormalWallets[0].availableBalanceFen, state.v3FormalWallets[0].frozenBalanceFen], [8000, 0]);
  assert.strictEqual(state.v3FormalWithdrawPaymentRefs.length, 1);
  assert.strictEqual(state.v3FormalWalletEntries.filter((row) => row.type === "WITHDRAW_COMPLETE").length, 1);
  assert.strictEqual(state.v3FormalWithdrawAudit.length, 6);
  assert.strictEqual(state.wallets[0].availableBalanceFen, 500000);
  console.log("Formal withdrawal review, release, payment registration and failure isolation passed");
}

function formalWeekFixture() {
  const source = structuredClone(inputs);
  const state = fixture();
  Object.assign(state.v3WeeklySettlementControl[0], formal);
  Object.assign(state.v3ReceiptWeeks[0], formal, { revision: 3 });
  const boundaryAt = new Date("2026-10-27T14:00:00Z");
  const boundaryOrder = { ...source.order, _id: "at-cutoff", receivedAt: boundaryAt };
  const boundaryEvent = { ...source.event, _id: "ORDER_RECEIVED:at-cutoff", orderId: boundaryOrder._id, receivedAt: boundaryAt };
  const boundaryPayment = attachPayment(boundaryOrder, "FIXTURE-CUTOFF");
  const newBuyer = { ...source.buyer, _id: "V3_MEMBER:new", userId: "new", referrerMemberId: "" };
  const anonymousProof = { ...source.buyerIdentity, _id: "INITIAL_MEMBER:new", userId: "new", memberId: newBuyer._id };
  const noReferrerOrder = { ...source.order, _id: "no-referrer", buyerMemberId: newBuyer._id, buyerUserId: "new" };
  const noReferrerEvent = { ...source.event, _id: "ORDER_RECEIVED:no-referrer", orderId: noReferrerOrder._id,
    buyerMemberId: newBuyer._id, buyerUserId: "new", ancestorMemberIds: [] };
  const noReferrerPayment = attachPayment(noReferrerOrder, "FIXTURE-NO-REFERRER");
  return { ...state, orders: [source.order, boundaryOrder, noReferrerOrder], v3EconomicEvents: [source.event, boundaryEvent, noReferrerEvent],
    v3FormalPaymentEvidence: [source.payment, boundaryPayment, noReferrerPayment],
    v3EconomicMembers: [source.buyer, source.beneficiary, newBuyer],
    v3InitialMemberIdentities: [source.buyerIdentity, source.beneficiaryIdentity, anonymousProof],
    v3ReferralRelations: [source.relation], v3FormalSettlementRuns: [], v3FormalSettlementItems: [],
    v3FormalSettlementCredits: [], v3FormalWallets: [], v3FormalWalletEntries: [] };
}

async function testFormalWeek() {
  const state = formalWeekFixture();
  const args = { db: database(state), settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"), maxItems: 1 };
  await assert.rejects(scanFormalDirectWeek({ ...args, now: new Date("2026-10-27T15:59:59.999Z") }), { code: "V3_FORMAL_DIRECT_WEEK_NOT_DUE" });
  state.v3ReceiptWeeks[0].isTestData = true;
  await assert.rejects(scanFormalDirectWeek(args), { code: "V3_FORMAL_DIRECT_WEEK_NOT_FENCED" });
  state.v3ReceiptWeeks[0].isTestData = false;
  const [firstEvent] = state.v3EconomicEvents;
  firstEvent.isTestData = true;
  await assert.rejects(prepareFormalDirectWeek(args), { code: "V3_FORMAL_DIRECT_WEEK_SOURCE_INVALID" });
  firstEvent.isTestData = false;
  state.v3ReceiptWeeks[0].revision++;
  await assert.rejects(prepareFormalDirectWeek(args), { code: "V3_FORMAL_DIRECT_WEEK_COUNT_MISMATCH" });
  state.v3ReceiptWeeks[0].revision--;
  const empty = structuredClone(state);
  empty.v3ReceiptWeeks[0].revision = 0;
  empty.v3EconomicEvents.length = 0;
  const emptyRun = await prepareFormalDirectWeek({ ...args, db: database(empty) });
  assert.strictEqual(emptyRun.complete, true);
  assert.strictEqual(emptyRun.itemCount, 0);
  assert.strictEqual(empty.v3FormalSettlementItems.length, 0);
  assert.strictEqual(empty.v3FormalWallets.length, 0);
  const snapshot = await scanFormalDirectWeek(args);
  assert.strictEqual(snapshot.receiptCount, 3);
  assert.strictEqual(snapshot.totalFen, 18000);
  assert.deepStrictEqual(snapshot.items.map((row) => row.sourceId), ["ORDER_RECEIVED:at-cutoff", "ORDER_RECEIVED:o"]);
  const partial = await prepareFormalDirectWeek(args);
  assert.strictEqual(partial.complete, false);
  assert.strictEqual(partial.nextIndex, 1);
  const itemId = state.v3FormalSettlementItems[0]._id;
  await assert.rejects(postFormalDirectSettlementItem({ db: args.db, runId: partial.runId, itemId }),
    { code: "V3_FORMAL_CREDIT_UNVERIFIED" });
  const missingState = structuredClone(state);
  missingState.v3FormalSettlementItems.length = 0;
  await assert.rejects(prepareFormalDirectWeek({ ...args, db: database(missingState) }), { code: "V3_FORMAL_DIRECT_WEEK_ITEM_INVALID" });
  assert.strictEqual(missingState.v3FormalSettlementRuns[0].snapshotVerified, false);
  const complete = await prepareFormalDirectWeek(args);
  assert.strictEqual(complete.complete, true);
  assert.strictEqual((await prepareFormalDirectWeek(args)).nextIndex, 2);
  assert.strictEqual(state.v3FormalWallets.length, 0);
  const itemToPost = { db: args.db, runId: complete.runId, itemId };
  const priorOperator = state.v3FormalPaymentEvidence[1].confirmedBy;
  state.v3FormalPaymentEvidence[1].confirmedBy = "different-proof";
  await assert.rejects(postFormalDirectSettlementItem(itemToPost), { code: "V3_FORMAL_CREDIT_UNVERIFIED" });
  state.v3FormalPaymentEvidence[1].confirmedBy = priorOperator;
  assert.strictEqual((await postFormalDirectSettlementItem(itemToPost)).created, true);
  assert.strictEqual(state.v3FormalWallets[0].availableBalanceFen, 9000);
  console.log("Formal weekly DIRECT sources, exact cutoff, resume, missing items and proof fingerprint passed");
}
async function testFormalCoordinator() {
  const state = formalWeekFixture();
  const [control] = state.v3WeeklySettlementControl;
  control.firstFormalDirectWeek = "2026-10-28";
  const firstReceipt = Math.min(...state.v3EconomicEvents.map((event) => event.receivedAt.getTime()));
  control.fenceStartedAt = new Date(firstReceipt);
  const [fence] = state.v3ReceiptWeeks;
  fence.status = "OPEN";
  delete fence.closedAt;
  const runtimeContext = { namespace: "cloud1-d0gg4j781065160fc" };
  const args = { db: database(state), runtimeContext, now: new Date("2026-10-28T00:00:00Z"), maxItems: 1 };
  const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_ORDER_RELEASE", "V3_FORMAL_DIRECT_WEEK_RELEASE"];
  const previous = keys.map((key) => process.env[key]);
  try {
    for (const key of keys) delete process.env[key];
    process.env.TCB_ENV = runtimeContext.namespace;
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    await assert.rejects(runFormalDirectWeek(args), { code: "FORMAL_ENVIRONMENT_REQUIRED" });
    process.env.V3_FORMAL_DIRECT_WEEK_RELEASE = "enabled";
    assert.strictEqual((await runFormalDirectWeek({ ...args, now: new Date("2026-10-27T15:59:59.999Z") })).reason, "NOT_DUE");
    control.fenceStartedAt = new Date(firstReceipt + 1);
    await assert.rejects(runFormalDirectWeek(args), { code: "V3_FORMAL_DIRECT_WEEK_SOURCE_INVALID" });
    assert.strictEqual(state.v3ReceiptWeeks[0].status, "OPEN");
    control.fenceStartedAt = new Date(firstReceipt);
    fence.revision++;
    await assert.rejects(runFormalDirectWeek(args), { code: "V3_FORMAL_DIRECT_WEEK_COUNT_MISMATCH" });
    assert.strictEqual(state.v3ReceiptWeeks[0].status, "OPEN");
    fence.revision--;
    assert.strictEqual((await runFormalDirectWeek(args)).prepared, 1);
    assert.strictEqual((await runFormalDirectWeek(args)).prepared, 2);
    assert.strictEqual(state.v3ReceiptWeeks[0].status, "CLOSED");
    assert.strictEqual(state.v3FormalWallets.length, 0);
    const wrap = (name, message, predicate = () => true) => ({ ...args.db,
      runTransaction: (fn) => args.db.runTransaction((tx) => fn({ collection(collectionName) {
        const collection = tx.collection(collectionName);
        if (collectionName !== name) return collection;
        return { ...collection, doc(id) { const original = collection.doc(id); return { ...original, async update(data) {
          if (predicate(data)) throw new Error(message);
          return original.update(data);
        } }; } };
      } }))
    });
    await assert.rejects(runFormalDirectWeek({ ...args, db: wrap("v3FormalSettlementRuns", "posting progress write failed",
      ({ data }) => data.postedNextIndex > 0) }), /posting progress write failed/);
    assert.strictEqual(state.v3FormalSettlementRuns[0].postedNextIndex, 0);
    assert.strictEqual(state.v3FormalWallets.length, 0);
    assert.strictEqual(state.v3FormalSettlementCredits.length, 0);
    assert.strictEqual(state.v3FormalWalletEntries.length, 0);
    assert.strictEqual((await runFormalDirectWeek(args)).reason, "POSTING");
    assert.strictEqual(state.v3FormalWallets[0].availableBalanceFen, 9000);
    assert.strictEqual(state.v3FormalSettlementRuns[0].postedNextIndex, 1);
    await assert.rejects(runFormalDirectWeek({ ...args, db: wrap("v3WeeklySettlementControl", "period cursor write failed") }), /period cursor write failed/);
    assert.strictEqual(state.v3FormalWallets[0].availableBalanceFen, 18000);
    assert.strictEqual(state.v3FormalSettlementRuns[0].walletPostingStatus, "COMPLETE");
    assert.strictEqual(state.v3WeeklySettlementControl[0].lastFormalDirectWeek, undefined);
    assert.deepStrictEqual(await runFormalDirectWeek(args), { settlementDate: "2026-10-28", completed: true, processed: 0, amountFen: 18000 });
    assert.strictEqual(state.v3FormalWalletEntries.length, 2);
    assert.strictEqual(state.v3WeeklySettlementControl[0].lastFormalDirectWeek, "2026-10-28");
    assert.deepStrictEqual(await runFormalDirectWeek(args), { settlementDate: "2026-11-04", completed: false, reason: "NOT_DUE" });
    console.log("Formal DIRECT coordinator closes, stages, rolls back posting and resumes without double credit");
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
}
testWalletCredit().then(testFormalWithdraw).then(testFormalWeek).then(testFormalCoordinator)
  .catch((error) => { console.error(error); process.exitCode = 1; });
