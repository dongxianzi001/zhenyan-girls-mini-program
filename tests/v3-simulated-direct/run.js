const assert = require("assert");
const Module = require("module");
const { createSimulatedDirectReward } = require("../../cloudfunctions/shared/v3-simulated-direct");
const time = new Date("2026-10-26T10:00:00Z");
const initial = () => ({
  orders: [{ _id: "o", economicDomain: "V3", businessBaseline: "V3-BUSINESS-BASELINE-20261031-REV2", status: "RECEIVED", paymentReview: { status: "CONFIRMED" }, buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0, paidAt: new Date("2026-10-19T10:00:00Z"), shippedAt: new Date("2026-10-19T10:00:00Z"), packageCode: "MASK", receivedAt: time, items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }] }],
  v3EconomicEvents: [{ _id: "ORDER_RECEIVED:o", domain: "V3", type: "ORDER_RECEIVED", orderId: "o", buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", amountFen: 45000, receivedAt: time, baseline: "V3-BUSINESS-BASELINE-20261031-REV2", packageCode: "MASK", rewardConfigSnapshot: { directEligible: true }, ancestorMemberIds: ["V3_MEMBER:a"] }],
  v3EconomicMembers: [{ _id: "V3_MEMBER:a", userId: "a", domain: "V3" }],
  v3InitialMemberIdentities: [{ _id: "INITIAL_MEMBER:a", userId: "a", memberId: "V3_MEMBER:a", domain: "V3", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: time, effectiveAt: time }],
  v3SimulatedDirectSources: [], v3SimulatedDirectRewards: [],
  v3SimulatedTeamRewards: [{ _id: "team", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, type: "TEAM", eventId: "ORDER_RECEIVED:o", orderId: "o", beneficiaryMemberId: "V3_MEMBER:a", amountFen: 1350, level: "DISTRICT" }],
  wallets: [{ _id: "legacy", availableFen: 123 }]
});
function memory(seed, failSource = false) {
  let state = structuredClone(seed);
  return { serverDate: () => time, data: () => structuredClone(state), async runTransaction(fn) {
    const copy = structuredClone(state);
    const tx = { collection(name) { return {
      where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: (copy[name] || []).filter((row) => row._id === _id) }) }) }),
      add: async ({ data }) => { if (failSource && name === "v3SimulatedDirectSources") throw new Error("source write failed"); copy[name].push(data); }
    }; } };
    const result = await fn(tx); state = copy; return { result };
  } };
}
async function main() {
  const runtimeContext = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  const db = memory(initial());
  await assert.rejects(createSimulatedDirectReward({ db, eventId: "ORDER_RECEIVED:o" }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  const result = await createSimulatedDirectReward({ db, eventId: "ORDER_RECEIVED:o", runtimeContext });
  assert.strictEqual(result.amountFen, 9000);
  assert.strictEqual(result.settlementDate, "2026-10-28");
  assert.strictEqual(db.data().v3SimulatedDirectRewards[0].fundDomain, "TEST_SIMULATION");
  assert.strictEqual(db.data().v3SimulatedDirectRewards[0].isTestData, true);
  assert.deepStrictEqual(db.data().wallets, initial().wallets);
  assert.strictEqual((await createSimulatedDirectReward({ db, eventId: "ORDER_RECEIVED:o", runtimeContext })).reason, "ALREADY_PROCESSED");
  assert.strictEqual(db.data().v3SimulatedDirectRewards.length, 1);
  const badReplay = db.data(); badReplay.v3InitialMemberIdentities[0].effectiveAt = new Date(time.getTime() + 1);
  const replayDb = memory(badReplay);
  await assert.rejects(createSimulatedDirectReward({ db: replayDb, eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_BENEFICIARY_INVALID" });
  assert.deepStrictEqual(replayDb.data(), badReplay);
  const tampered = db.data(); tampered.v3SimulatedDirectRewards[0].fundDomain = "FORMAL";
  await assert.rejects(createSimulatedDirectReward({ db: memory(tampered), eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_SOURCE_INCONSISTENT" });
  for (const [field, value] of Object.entries({ domain: "V2", isTestData: false, type: "TEAM", orderId: "other", settlementDate: "2026-11-04", status: "PAID", ruleVersion: "old" })) {
    const changed = db.data(); changed.v3SimulatedDirectRewards[0][field] = value;
    await assert.rejects(createSimulatedDirectReward({ db: memory(changed), eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_SOURCE_INCONSISTENT" });
  }
  for (const [field, value] of [["freightFen", 1], ["paidAt", new Date("2026-10-20T10:00:00Z")], ["shippedAt", new Date("2026-10-20T10:00:00Z")], ["receivedAt", new Date(NaN)]]) {
    const invalid = initial(); invalid.orders[0][field] = value;
    if (field === "receivedAt") invalid.v3EconomicEvents[0].receivedAt = value;
    const invalidDb = memory(invalid);
    await assert.rejects(createSimulatedDirectReward({ db: invalidDb, eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_SOURCE_INVALID" });
    assert.strictEqual(invalidDb.data().v3SimulatedDirectRewards.length, 0);
    assert.strictEqual(invalidDb.data().v3SimulatedDirectSources.length, 0);
  }
  const noProof = initial(); noProof.v3InitialMemberIdentities = [];
  await assert.rejects(createSimulatedDirectReward({ db: memory(noProof), eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_BENEFICIARY_INVALID" });
  for (const invalidTime of [new Date(time.getTime() + 1), new Date(NaN), "2026-10-01"]) {
    const invalid = initial(); invalid.v3InitialMemberIdentities[0].effectiveAt = invalidTime;
    const invalidDb = memory(invalid);
    await assert.rejects(createSimulatedDirectReward({ db: invalidDb, eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_BENEFICIARY_INVALID" });
    assert.strictEqual(invalidDb.data().v3SimulatedDirectSources.length, 0);
    assert.strictEqual(invalidDb.data().v3SimulatedDirectRewards.length, 0);
    assert.deepStrictEqual(invalidDb.data().wallets, initial().wallets);
  }
  const self = initial(); self.v3EconomicEvents[0].ancestorMemberIds = ["V3_MEMBER:b"];
  await assert.rejects(createSimulatedDirectReward({ db: memory(self), eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_SOURCE_INVALID" });
  const missingParent = initial(); missingParent.v3EconomicEvents[0].ancestorMemberIds = [];
  const noParentDb = memory(missingParent);
  assert.strictEqual((await createSimulatedDirectReward({ db: noParentDb, eventId: "ORDER_RECEIVED:o", runtimeContext })).amountFen, 0);
  assert.strictEqual(noParentDb.data().v3SimulatedDirectRewards.length, 0);
  const configured = initial();
  const config = { directEligible: false };
  const performance = { agentUpgradeEligible: true, teamPerformanceEligible: true, directRecruitEligible: false };
  Object.assign(configured.orders[0], { packageCode: "NEW_PACKAGE", packagePolicyVersion: "V3_CONFIGURED_PACKAGE_1", rewardConfigSnapshot: { ...config }, performanceConfigSnapshot: { ...performance } });
  Object.assign(configured.orders[0].items[0], { productId: "new-product", rewardConfigSnapshot: { ...config }, performanceConfigSnapshot: { ...performance } });
  Object.assign(configured.v3EconomicEvents[0], { packageCode: "NEW_PACKAGE", rewardConfigSnapshot: { ...config }, performanceConfigSnapshot: { ...performance } });
  const disabledDb = memory(configured);
  assert.strictEqual((await createSimulatedDirectReward({ db: disabledDb, eventId: "ORDER_RECEIVED:o", runtimeContext })).amountFen, 0);
  assert.strictEqual(disabledDb.data().v3SimulatedDirectRewards.length, 0);
  assert.strictEqual((await createSimulatedDirectReward({ db: disabledDb, eventId: "ORDER_RECEIVED:o", runtimeContext })).reason, "ALREADY_PROCESSED");
  assert.deepStrictEqual(disabledDb.data().wallets, initial().wallets);
  const mismatched = structuredClone(configured); mismatched.orders[0].rewardConfigSnapshot.directEligible = true;
  await assert.rejects(createSimulatedDirectReward({ db: memory(mismatched), eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_ELIGIBILITY_UNCONFIRMED" });
  const enabled = structuredClone(configured);
  enabled.orders[0].rewardConfigSnapshot.directEligible = true;
  enabled.orders[0].items[0].rewardConfigSnapshot.directEligible = true;
  enabled.v3EconomicEvents[0].rewardConfigSnapshot.directEligible = true;
  assert.strictEqual((await createSimulatedDirectReward({ db: memory(enabled), eventId: "ORDER_RECEIVED:o", runtimeContext })).amountFen, 9000);
  const fixedDisabled = initial(); fixedDisabled.v3EconomicEvents[0].rewardConfigSnapshot.directEligible = false;
  await assert.rejects(createSimulatedDirectReward({ db: memory(fixedDisabled), eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_ELIGIBILITY_UNCONFIRMED" });
  const missingVersion = structuredClone(configured); delete missingVersion.orders[0].packagePolicyVersion;
  await assert.rejects(createSimulatedDirectReward({ db: memory(missingVersion), eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_ELIGIBILITY_UNCONFIRMED" });
  const forgedFixed = initial(); forgedFixed.orders[0].packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
  forgedFixed.orders[0].items[0].priceFen = 1; forgedFixed.orders[0].items[0].subtotalFen = 1;
  forgedFixed.orders[0].goodsAmountFen = 1; forgedFixed.orders[0].payAmountFen = 1; forgedFixed.v3EconomicEvents[0].amountFen = 1;
  await assert.rejects(createSimulatedDirectReward({ db: memory(forgedFixed), eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_ELIGIBILITY_UNCONFIRMED" });
  const discount = initial(); discount.orders[0].goodsAmountFen = 40000; discount.orders[0].payAmountFen = 40000; discount.v3EconomicEvents[0].amountFen = 40000;
  await assert.rejects(createSimulatedDirectReward({ db: memory(discount), eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_ELIGIBILITY_UNCONFIRMED" });
  const cutoff = initial(); cutoff.orders[0].receivedAt = new Date("2026-10-27T14:00:00Z"); cutoff.v3EconomicEvents[0].receivedAt = cutoff.orders[0].receivedAt;
  assert.strictEqual((await createSimulatedDirectReward({ db: memory(cutoff), eventId: "ORDER_RECEIVED:o", runtimeContext })).settlementDate, "2026-10-28");
  const legacy = initial(); legacy.orders[0].economicDomain = "V2";
  await assert.rejects(createSimulatedDirectReward({ db: memory(legacy), eventId: "ORDER_RECEIVED:o", runtimeContext }), { code: "V3_DIRECT_SOURCE_INVALID" });
  const broken = memory(initial(), true);
  await assert.rejects(createSimulatedDirectReward({ db: broken, eventId: "ORDER_RECEIVED:o", runtimeContext }), /source write failed/);
  assert.strictEqual(broken.data().v3SimulatedDirectRewards.length, 0);
  assert.deepStrictEqual(broken.data().wallets, initial().wallets);
  const apiDb = memory(initial());
  apiDb.command = {};
  apiDb.collection = (name) => ({ where: (criteria) => {
    let skip = 0;
    let limit = 20;
    const matching = () => (apiDb.data()[name] || []).filter((row) => Object.keys(criteria).every((key) => row[key] === criteria[key]));
    const query = { count: async () => ({ total: matching().length }), orderBy: () => query,
      skip: (value) => { skip = value; return query; }, limit: (value) => { limit = value; return query; },
      get: async () => ({ data: matching().slice(skip, skip + limit) }) };
    return query;
  } });
  let admin = false;
  const cloud = { init() {}, database: () => apiDb };
  const identity = { isAdmin: async () => ({ isAdmin: admin, identity: { uid: "admin" } }) };
  const originalRequire = Module.prototype.require;
  let api;
  try {
    Module.prototype.require = function (name) {
      if (name === "wx-server-sdk") return cloud;
      if (name === "./adminIdentity") return identity;
      return originalRequire.apply(this, arguments);
    };
    api = require("../../cloudfunctions/adminRewardApi/index.js");
  } finally { Module.prototype.require = originalRequire; }
  const action = { action: "processV3SimulatedDirect", eventId: "ORDER_RECEIVED:o", fundDomain: "FORMAL", isTestData: false };
  assert.strictEqual((await api.main(action, runtimeContext)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual((await api.main({ action: "listV3SimulatedDirectRewards" }, runtimeContext)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual((await api.main({ action: "listV3SimulatedTeamRewards", eventId: "ORDER_RECEIVED:o" }, runtimeContext)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual((await api.main({ action: "retryIncompleteOrderRewards", orderId: "historical" }, runtimeContext)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual(apiDb.data().v3SimulatedDirectRewards.length, 0);
  admin = true;
  const beforeLegacyActions = structuredClone(apiDb.data());
  for (const legacyAction of ["generateQuarterSettlement", "cancelQuarterSettlement", "retryIncompleteOrderRewards"]) {
    const blocked = await api.main({ action: legacyAction, periodKey: "2026-Q2", settlementId: "historical" }, runtimeContext);
    assert.strictEqual(blocked.code, "LEGACY_REWARD_DISABLED");
  }
  for (const withdrawalAction of ["startWithdrawReview", "approveWithdraw", "rejectWithdraw", "markWithdrawPaid"]) {
    const blocked = await api.main({ action: withdrawalAction, withdrawId: "historical" }, runtimeContext);
    assert.strictEqual(blocked.code, "WITHDRAW_SOURCE_UNVERIFIED");
  }
  assert.deepStrictEqual(apiDb.data(), beforeLegacyActions);
  assert.strictEqual((await api.main(action, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  assert.strictEqual(apiDb.data().v3SimulatedDirectRewards.length, 0);
  assert.strictEqual((await api.main(action, runtimeContext)).success, true);
  assert.strictEqual(apiDb.data().v3SimulatedDirectRewards[0].fundDomain, "TEST_SIMULATION");
  assert.strictEqual(apiDb.data().v3SimulatedDirectRewards[0].isTestData, true);
  const listing = await api.main({ action: "listV3SimulatedDirectRewards", pageSize: 200 }, runtimeContext);
  assert.strictEqual(listing.success, true);
  assert.strictEqual(listing.data.total, 1);
  assert.strictEqual(listing.data.pageSize, 100);
  assert.strictEqual(listing.data.list[0].amountFen, 9000);
  const selected = await api.main({ action: "listV3SimulatedDirectRewards", eventId: "ORDER_RECEIVED:o" }, runtimeContext);
  assert.strictEqual(selected.data.eventId, "ORDER_RECEIVED:o");
  assert.strictEqual(selected.data.total, 1);
  assert.strictEqual((await api.main({ action: "listV3SimulatedDirectRewards", eventId: "ORDER_RECEIVED:other" }, runtimeContext)).data.total, 0);
  assert.strictEqual((await api.main({ action: "listV3SimulatedDirectRewards", eventId: "invalid" }, runtimeContext)).code, "INVALID_REQUEST");
  const teamListing = await api.main({ action: "listV3SimulatedTeamRewards", eventId: "ORDER_RECEIVED:o" }, runtimeContext);
  assert.strictEqual(teamListing.data.total, 1);
  assert.strictEqual(teamListing.data.list[0].amountFen, 1350);
  assert.strictEqual((await api.main({ action: "listV3SimulatedTeamRewards", eventId: "ORDER_RECEIVED:other" }, runtimeContext)).data.total, 0);
  assert.strictEqual((await api.main({ action: "listV3SimulatedTeamRewards" }, runtimeContext)).code, "INVALID_REQUEST");
  assert.deepStrictEqual(apiDb.data().wallets, initial().wallets);
  console.log("V3 simulated direct reward tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
