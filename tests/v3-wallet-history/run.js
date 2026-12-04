const assert = require("assert");
const Module = require("module");
const { database } = require("../v3-weekly-source-scan/run");
const { formalItemHash } = require("../../cloudfunctions/shared/v3-formal-settlement-link");
const rows = {
  users: [{ _id: "u", openid: "openid" }],
  wallets: [{ _id: "old-wallet", userId: "u", availableBalanceFen: 500000, frozenBalanceFen: 20000 }],
  systemSettings: [{ key: "withdrawRules", value: { enabled: true, minimumAmountFen: 10000 } }],
  walletRecords: [{ _id: "old-record", walletId: "old-wallet", amountFen: 500000 }],
  withdrawRequests: [{ _id: "old-request", userId: "u", status: "PENDING", amountFen: 20000 }]
};
let writes = 0;
const fixtureDb = database(rows);
const db = { serverDate: fixtureDb.serverDate, runTransaction: fixtureDb.runTransaction, command: { exists: (exists) => ({ exists }), gte: (bound) => ({ bound }) }, collection(name) {
  let filter = {};
  let offset = 0, size = Infinity;
  const matching = () => rows[name].filter((row) => Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === "object" && "exists" in value) return Object.hasOwn(row, key) === value.exists;
    if (key === "recipients.memberId") return row.recipients.some((recipient) => recipient.memberId === value);
    if (value && typeof value === "object" && "bound" in value) return row[key] >= value.bound;
    return row[key] === value;
  }));
  const query = {
    where(value) { filter = value; return query; }, limit(value) { size = value; return query; }, skip(value) { offset = value; return query; }, orderBy() { return query; },
    async get() { return { data: matching().slice(offset, offset + size) }; },
    async count() { return { total: matching().length }; },
    update() { writes++; throw new Error("unexpected write"); }
  };
  return query;
} };
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: "openid" }) };
const originalRequire = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) { return name === "wx-server-sdk" ? cloud : originalRequire.apply(this, arguments); };
  api = require("../../cloudfunctions/walletApi/index.js");
} finally { Module.prototype.require = originalRequire; }

async function main() {
  const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  const before = structuredClone(rows);
  const result = await api.main({ action: "getMyWallet" }, ctx);
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.wallet.availableBalanceFen, 0);
  assert.strictEqual(result.data.rules.enabled, false);
  assert.strictEqual(result.data.rules.minimumAmountFen, 10000);
  assert.strictEqual(result.data.historicalWallet.availableBalanceFen, 500000);
  assert.strictEqual(result.data.records[0]._id, "old-record");
  assert.strictEqual(result.data.withdrawals[0]._id, "old-request");
  assert.strictEqual((await api.main({ action: "cancelWithdraw", withdrawId: "old-request" }, ctx)).code, "LEGACY_WITHDRAW_READ_ONLY");
  assert.strictEqual((await api.main({ action: "cancelWithdraw" }, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  assert.strictEqual(writes, 0);
  assert.deepStrictEqual(rows, before);
  // A malformed or different legacy setting must not control V3 wallet display.
  rows.systemSettings[0].value = { enabled: true, minimumAmountFen: 20000, maximumAmountFen: 1 };
  const legacyRule = await api.main({ action: "getMyWallet" }, ctx);
  assert.strictEqual(legacyRule.success, true);
  assert.deepStrictEqual(legacyRule.data.rules, { enabled: false, minimumAmountFen: 10000, maximumAmountFen: 0 });
  assert.strictEqual(legacyRule.data.historicalWallet.availableBalanceFen, 500000);
  for (let i = 0; i < 24; i += 1) rows.walletRecords.push({ _id: `record-${i}`, walletId: "old-wallet", amountFen: 100 });
  for (let i = 0; i < 11; i += 1) rows.withdrawRequests.push({ _id: `request-${i}`, userId: "u", status: "PAID", amountFen: 100 });
  const later = await api.main({ action: "getMyWallet", page: 2, pageSize: 20, withdrawPage: 2 }, ctx);
  assert.strictEqual(later.data.records.length, 5);
  assert.strictEqual(later.data.withdrawals.length, 2);
  assert.strictEqual(later.data.total, 25);
  assert.strictEqual(later.data.withdrawalTotal, 12);
  assert.strictEqual(later.data.wallet.availableBalanceFen, 0);
  assert.strictEqual(later.data.rules.enabled, false);
  assert.strictEqual(writes, 0);
  rows.wallets = [];
  const withoutWallet = await api.main({ action: "getMyWallet" }, ctx);
  assert.strictEqual(withoutWallet.data.historicalWallet, null);
  assert.strictEqual(withoutWallet.data.withdrawals[0]._id, "old-request");
  assert.strictEqual(withoutWallet.data.rules.enabled, false);
  rows.users.push({ _id: "duplicate", openid: "openid" });
  const ambiguous = await api.main({ action: "getMyWallet" }, ctx);
  assert.strictEqual(ambiguous.code, "USER_IDENTITY_AMBIGUOUS");
  assert.strictEqual(ambiguous.data, undefined);
  assert.strictEqual(writes, 0);
  console.log("V3 wallet historical isolation tests passed");
}
async function testFormalMemberEntry() {
  const productionId = "cloud1-d0gg4j781065160fc";
  const testId = "zhenyan-test-d2grtc0azb3718b06";
  const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_WALLET_RELEASE", "V3_FORMAL_ORDER_RELEASE", "V3_FORMAL_BANK_CARD_KEY"];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    rows.users.pop();
    const identity = { userId: "u", memberId: "V3_MEMBER:u", domain: "V3", fundDomain: "FORMAL", isTestData: false };
    const walletId = "V3_FORMAL_WALLET:V3_MEMBER:u";
    rows.v3FormalWallets = [{ ...identity, _id: walletId, availableBalanceFen: 18000, frozenBalanceFen: 0 }];
    rows.v3FormalWithdrawRequests = [{ ...identity, _id: "simulated", isTestData: true, walletId, amountFen: 80000 }];
    rows.v3FormalWalletEntries = [{ ...identity, _id: "credit", walletId, type: "REWARD_CREDIT", rewardType: "TEAM", amountFen: 18000, creditId: "credit-link", itemHash: "hash" },
      { ...identity, _id: "simulation", walletId, type: "REWARD_CREDIT", amountFen: 72000, fundDomain: "TEST_SIMULATION" }];
    rows.v3FormalSettlementCredits = [{ ...identity, _id: "credit-link", beneficiaryMemberId: identity.memberId, status: "SETTLED",
      type: "TEAM", amountFen: 18000, itemHash: "hash", sourceId: "ORDER_RECEIVED:example", settlementDate: "2026-11-25" }];
    rows.v3EconomicEvents = [{ ...identity, _id: "ORDER_RECEIVED:example", type: "ORDER_RECEIVED", orderId: "order" }];
    rows.orders = [{ ...identity, _id: "order", economicDomain: "V3", orderNo: "2026112512345678", receiverName: "private buyer" }];
    const runId = "V3_FORMAL_DIRECT_WEEK:2026-11-25";
    const run = { ...identity, _id: runId, status: "SETTLEMENT_COMPLETE", walletPostingStatus: "PENDING", snapshotVerified: true,
      snapshotDigest: "a".repeat(64), postedNextIndex: 1, itemCount: 2 };
    const item = (index) => ({ ...identity, runId, index, beneficiaryMemberId: identity.memberId, type: "DIRECT", amountFen: 3500,
      rewardId: `direct-${index}`, sourceId: `order-${index}`, ruleVersion: "rev2", sourceEvidenceHash: "evidence" });
    rows.v3FormalSettlementItems = [0, 1].map((index) => ({ ...item(index), itemHash: formalItemHash(item(index), run.snapshotDigest) }));
    run.itemHashes = rows.v3FormalSettlementItems.map(({ itemHash }) => itemHash);
    rows.v3FormalSettlementItems.push({ ...rows.v3FormalSettlementItems[1], isTestData: true, amountFen: 500000 });
    rows.v3FormalSettlementRuns = [run];
    rows.v3FormalTeamSources = [{ ...identity, walletPostingStatus: "PENDING", sourceEvidenceHash: "source",
      recipients: [{ memberId: identity.memberId, amountFen: 2500 }, { memberId: "V3_MEMBER:other", amountFen: 4500 }] }];
    rows.v3FormalPeerAccruals = [{ ...identity, type: "PEER", status: "ACCRUED", beneficiaryMemberId: identity.memberId,
      eligible: true, postingEvidenceHash: "source", amountFen: 500 }];
    const formalRules = { _id: "V3_FORMAL_WITHDRAW_RULES", domain: "V3", fundDomain: "FORMAL", enabled: true };
    rows.systemSettings.push(formalRules);
    const accountInfo = { payeeName: "测试收款人", bankName: "测试银行", bankCardNo: "000000000000", phone: "10000000000" };
    const request = { action: "applyWithdraw", userId: "other", amountFen: 10000, clientRequestId: "member-fixture", accountInfo };
    const call = (event, namespace = productionId) => api.main(event, { namespace });
    assert.strictEqual((await call({ ...request, V3_FORMAL_WALLET_RELEASE: "enabled" })).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env.V3_FORMAL_WALLET_RELEASE = "enabled";
    process.env.TCB_ENV = testId;
    assert.strictEqual((await call(request, testId)).code, "WITHDRAW_SOURCE_UNVERIFIED");
    assert.strictEqual((await call(request)).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env.TCB_ENV = productionId;
    delete process.env.V3_FORMAL_WALLET_RELEASE;
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    formalRules.isTestData = false;
    const readOnly = await call({ action: "getMyWallet", rewardCreditsOnly: true, includePending: true, includeRewardSource: true, userId: "other" });
    assert.strictEqual(readOnly.data.formalMode, true);
    assert.strictEqual(readOnly.data.wallet.availableBalanceFen, 18000);
    assert.strictEqual(readOnly.data.rules.enabled, false);
    assert.deepStrictEqual(readOnly.data.records.map((row) => row._id), ["credit"]);
    assert.strictEqual(readOnly.data.pendingRewardFen, 6500);
    assert.strictEqual(readOnly.data.records[0].orderSuffix, "12345678");
    assert.strictEqual(readOnly.data.records[0].settlementDate, "2026-11-25");
    assert.doesNotMatch(JSON.stringify(readOnly.data), /private buyer|2026112512345678/);
    rows.v3FormalSettlementItems[1].amountFen++;
    const unverified = await call({ action: "getMyWallet", rewardCreditsOnly: true, includePending: true });
    assert.strictEqual(unverified.data.pendingRewardFen, null);
    assert.strictEqual(unverified.data.wallet.availableBalanceFen, 18000);
    rows.v3FormalSettlementItems[1].amountFen--;
    const beforeDisabled = structuredClone(rows);
    assert.strictEqual((await call({ ...request, V3_FORMAL_WALLET_RELEASE: "enabled" })).code, "WITHDRAW_DISABLED");
    assert.deepStrictEqual(rows, beforeDisabled);
    assert.strictEqual((await call({ action: "getMyWallet" }, testId)).code, "TEST_ENVIRONMENT_REQUIRED");
    delete formalRules.isTestData;
    delete process.env.V3_FORMAL_ORDER_RELEASE;
    process.env.V3_FORMAL_WALLET_RELEASE = "enabled";
    assert.strictEqual((await call({ action: "getMySimulatedRewards" })).code, "INVALID_REQUEST");
    const history = await call({ action: "getMyHistoricalWallet" });
    assert.strictEqual(history.data.wallet.availableBalanceFen, 0);
    assert.strictEqual(history.data.withdrawals[0]._id, "old-request");
    const initial = await call({ action: "getMyWallet" });
    assert.strictEqual(initial.data.formalMode, true);
    assert.strictEqual(initial.data.rules.enabled, false);
    assert.strictEqual(initial.data.wallet.availableBalanceFen, 18000);
    assert.deepStrictEqual(initial.data.records.map((record) => record._id), ["credit"]);
    assert.strictEqual(initial.data.withdrawals.length, 0);
    assert.strictEqual((await call(request)).code, "WITHDRAW_DISABLED");
    formalRules.isTestData = true;
    assert.strictEqual((await call({ action: "getMyWallet" })).data.rules.enabled, false);
    assert.strictEqual((await call(request)).code, "WITHDRAW_DISABLED");
    formalRules.isTestData = false;
    formalRules.enabled = false;
    assert.strictEqual((await call(request)).code, "WITHDRAW_DISABLED");
    assert.strictEqual(rows.v3FormalWithdrawRequests.length, 1);
    assert.strictEqual(rows.v3FormalWallets[0].availableBalanceFen, 18000);
    formalRules.enabled = true;
    assert.strictEqual((await call({ action: "getMyWallet" })).data.rules.enabled, true);
    assert.strictEqual((await call(request)).code, "BANK_CARD_REQUIRED");
    assert.strictEqual((await call({ action: "listBankCards" })).code, "BANK_CARDS_UNAVAILABLE");
    process.env.V3_FORMAL_BANK_CARD_KEY = "a3".repeat(32);
    rows.v3FormalBankCards = [];
    const added = (await call({ action: "saveBankCard", accountInfo, userId: "other" })).data.cards[0];
    assert.strictEqual(added.bankCardMasked, "**** 0000");
    assert.strictEqual(rows.v3FormalBankCards[0].userId, "u");
    assert.doesNotMatch(JSON.stringify(rows.v3FormalBankCards), /000000000000|10000000000/);
    const ref = { bankCardId: added.id, bankCardRevision: added.revision };
    const edited = (await call({ action: "saveBankCard", ...ref, accountInfo: { ...accountInfo, bankBranch: "测试支行" } })).data.cards[0];
    assert.strictEqual((await call({ ...request, ...ref })).code, "BANK_CARD_CHANGED");
    assert.strictEqual((await call({ ...request, ...ref, bankCardId: "0".repeat(36) })).code, "BANK_CARD_CHANGED");
    Object.assign(request, ref, { bankCardRevision: edited.revision });
    assert.strictEqual((await call(request)).data.created, true);
    const snapshot = rows.v3FormalWithdrawRequests.find((row) => row.bankCardReference?.id === edited.id);
    assert.ok(snapshot.accountInfoEncrypted);
    assert.doesNotMatch(JSON.stringify(snapshot), /000000000000|10000000000/);
    assert.strictEqual((await call({ action: "removeBankCard", bankCardId: edited.id, bankCardRevision: edited.revision })).success, true);
    assert.deepStrictEqual((await call({ action: "listBankCards" })).data.cards, []);
    assert.strictEqual((await call(request)).data.created, false);
    rows.v3FormalWithdrawRequests.push({ ...identity, _id: "V3_FORMAL_WITHDRAW:V3_MEMBER:other:foreign-request",
      memberId: "V3_MEMBER:other", userId: "other", walletId: "V3_FORMAL_WALLET:V3_MEMBER:other", status: "PAID" });
    const recovered = await call({ action: "getMyWallet", clientRequestId: request.clientRequestId, userId: "other" });
    assert.deepStrictEqual(recovered.data.recoveredRequest, { status: "PENDING" });
    const rewards = (await call({ action: "getMyWallet", rewardCreditsOnly: true, clientRequestId: request.clientRequestId, userId: "other" })).data;
    assert.strictEqual(rewards.rewardCreditsOnly, true);
    assert.strictEqual(rewards.total, 1);
    assert.deepStrictEqual(rewards.records.map((row) => [row._id, row.rewardType, row.amountFen]), [["credit", "TEAM", 18000]]);
    assert.deepStrictEqual(rewards.withdrawals, []);
    assert.strictEqual(rewards.recoveredRequest, undefined);
    assert.strictEqual((await call({ action: "getMyWallet", clientRequestId: "foreign-request", userId: "other" })).data.recoveredRequest, undefined);
    const wallet = (await call({ action: "getMyWallet", userId: "other" })).data;
    assert.strictEqual(wallet.wallet.availableBalanceFen, 8000);
    assert.strictEqual(wallet.wallet.frozenBalanceFen, 10000);
    assert.strictEqual(wallet.records.find((row) => row.recordType === "WITHDRAW_FREEZE").withdrawRequestId, wallet.withdrawals[0]._id);
    assert.deepStrictEqual(wallet.withdrawals.map((row) => row.bankCardMasked), ["**** **** **** 0000"]);
    assert.doesNotMatch(JSON.stringify(wallet), /000000000000/);
    assert.strictEqual(rows.withdrawRequests.length, 12);
    console.log("Formal member wallet mock: trusted runtime, isolation, masking and authenticated submission passed");
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}
main().then(testFormalMemberEntry).catch((error) => { console.error(error); process.exitCode = 1; });
