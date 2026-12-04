const assert = require("assert");
const Module = require("module");
const { recordV3LifetimePerformance } = require("../../cloudfunctions/shared/v3-lifetime-performance");
const now = new Date("2026-10-31T00:00:00Z");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
function initial() {
  return { orders: [{ _id: "o", economicDomain: "V3", businessBaseline: "V3-BUSINESS-BASELINE-20261031-REV2", status: "RECEIVED", buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", paymentReview: { status: "CONFIRMED" }, goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0, paidAt: new Date(now.getTime() - 9 * 86400000), shippedAt: new Date(now.getTime() - 8 * 86400000), packageCode: "MASK", receivedAt: now, items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }] }],
    v3EconomicEvents: [{ _id: "ORDER_RECEIVED:o", domain: "V3", type: "ORDER_RECEIVED", baseline: "V3-BUSINESS-BASELINE-20261031-REV2", orderId: "o", buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", packageCode: "MASK", amountFen: 45000, ancestorMemberIds: ["V3_MEMBER:a", "V3_MEMBER:c"], receivedAt: now, performanceConfigSnapshot: { agentUpgradeEligible: true } }],
    v3EconomicMembers: ["a", "b", "c"].map((id) => ({ _id: `V3_MEMBER:${id}`, userId: id, domain: "V3", lifetimePerformanceFen: 0 })),
    v3InitialMemberIdentities: ["a", "b", "c"].map((id) => ({ _id: `INITIAL_MEMBER:${id}`, memberId: `V3_MEMBER:${id}`, userId: id, domain: "V3", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: now, effectiveAt: now })),
    v3LifetimePerformanceSources: [], v3LifetimeContributions: [], performanceRecords: [{ _id: "old", amountFen: 100 }] };
}
function memory(seed, failAt = "") {
  let state = structuredClone(seed);
  return { serverDate: () => now, data: () => structuredClone(state), async runTransaction(fn) {
    const copy = structuredClone(state);
    const tx = { collection(name) { return {
      where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: (copy[name] || []).filter((row) => row._id === _id) }) }) }),
      doc: (id) => ({ update: async ({ data }) => Object.assign(copy[name].find((row) => row._id === id), data) }),
      add: async ({ data }) => { if (failAt === name) throw new Error("simulated write failure"); copy[name].push(data); }
    }; } };
    const result = await fn(tx); state = copy; return { result };
  } };
}
async function main() {
  const db = memory(initial());
  await assert.rejects(recordV3LifetimePerformance({ db, eventId: "ORDER_RECEIVED:o" }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  const args = { db, eventId: "ORDER_RECEIVED:o", runtimeContext: context };
  assert.strictEqual((await recordV3LifetimePerformance(args)).ancestorCount, 2);
  assert.strictEqual(db.data().v3EconomicMembers[0].lifetimePerformanceFen, 45000);
  assert.strictEqual(db.data().v3EconomicMembers[1].lifetimePerformanceFen, 0);
  assert.strictEqual(db.data().v3EconomicMembers[2].lifetimePerformanceFen, 45000);
  assert.strictEqual((await recordV3LifetimePerformance(args)).reason, "ALREADY_PROCESSED");
  assert.strictEqual(db.data().v3LifetimeContributions.length, 2);
  assert.deepStrictEqual(db.data().performanceRecords, initial().performanceRecords);
  for (const field of ["early", "unpaid", "freight"]) {
    const invalid = initial();
    if (field === "early") invalid.orders[0].shippedAt = new Date(now.getTime() - 1000);
    if (field === "unpaid") invalid.orders[0].paidAt = new Date(invalid.orders[0].shippedAt.getTime() + 1000);
    if (field === "freight") invalid.orders[0].freightFen = 1;
    const invalidDb = memory(invalid);
    await assert.rejects(recordV3LifetimePerformance({ ...args, db: invalidDb }), { code: "V3_L_SOURCE_INVALID" });
    assert.strictEqual(invalidDb.data().v3LifetimePerformanceSources.length, 0);
    assert.strictEqual(invalidDb.data().v3EconomicMembers[0].lifetimePerformanceFen, 0);
  }
  const bad = initial(); bad.v3EconomicEvents[0].ancestorMemberIds.push("V3_MEMBER:b");
  await assert.rejects(recordV3LifetimePerformance({ ...args, db: memory(bad) }), { code: "V3_L_SOURCE_INVALID" });
  const noProof = initial(); noProof.v3InitialMemberIdentities = [];
  await assert.rejects(recordV3LifetimePerformance({ ...args, db: memory(noProof) }), { code: "V3_L_MEMBER_INVALID" });
  for (const invalidTime of [new Date(now.getTime() + 1), new Date(NaN), "2026-10-01"]) {
    const invalid = initial(); invalid.v3InitialMemberIdentities[2].effectiveAt = invalidTime;
    const invalidDb = memory(invalid);
    await assert.rejects(recordV3LifetimePerformance({ ...args, db: invalidDb }), { code: "V3_L_MEMBER_INVALID" });
    assert.strictEqual(invalidDb.data().v3LifetimePerformanceSources.length, 0);
    assert.strictEqual(invalidDb.data().v3LifetimeContributions.length, 0);
    assert.strictEqual(invalidDb.data().v3EconomicMembers[0].lifetimePerformanceFen, 0);
  }
  const rollback = memory(initial(), "v3LifetimePerformanceSources");
  await assert.rejects(recordV3LifetimePerformance({ ...args, db: rollback }), /simulated write failure/);
  assert.strictEqual(rollback.data().v3EconomicMembers[0].lifetimePerformanceFen, 0);
  assert.strictEqual(rollback.data().v3LifetimeContributions.length, 0);
  const discounted = initial(); discounted.orders[0].goodsAmountFen = discounted.orders[0].payAmountFen = discounted.v3EconomicEvents[0].amountFen = 40000;
  await assert.rejects(recordV3LifetimePerformance({ ...args, db: memory(discounted) }), { code: "V3_L_ELIGIBILITY_UNCONFIRMED" });
  function configured(eligible) {
    const data = initial(); const order = data.orders[0]; const event = data.v3EconomicEvents[0];
    const reward = { directEligible: true };
    const performance = { agentUpgradeEligible: eligible, teamPerformanceEligible: true, directRecruitEligible: false };
    order.packageCode = event.packageCode = "NEW_PACKAGE";
    order.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
    order.rewardConfigSnapshot = event.rewardConfigSnapshot = { ...reward };
    order.performanceConfigSnapshot = event.performanceConfigSnapshot = { ...performance };
    Object.assign(order.items[0], { productId: "p", rewardConfigSnapshot: { ...reward }, performanceConfigSnapshot: { ...performance } });
    return data;
  }
  for (const eligible of [true, false]) {
    const configuredDb = memory(configured(eligible));
    const configuredArgs = { ...args, db: configuredDb };
    assert.strictEqual((await recordV3LifetimePerformance(configuredArgs)).ancestorCount, eligible ? 2 : 0);
    assert.strictEqual((await recordV3LifetimePerformance(configuredArgs)).reason, "ALREADY_PROCESSED");
    assert.strictEqual(configuredDb.data().v3LifetimeContributions.length, eligible ? 2 : 0);
    assert.strictEqual(configuredDb.data().v3EconomicMembers[0].lifetimePerformanceFen, eligible ? 45000 : 0);
    assert.strictEqual(configuredDb.data().v3LifetimePerformanceSources[0].eligible, eligible);
  }
  const mismatched = configured(false); mismatched.orders[0].items[0].performanceConfigSnapshot.agentUpgradeEligible = true;
  await assert.rejects(recordV3LifetimePerformance({ ...args, db: memory(mismatched) }), { code: "V3_L_ELIGIBILITY_UNCONFIRMED" });
  const apiDb = memory(initial()); apiDb.command = {};
  let admin = false;
  const cloud = { init() {}, database: () => apiDb };
  const identity = { isAdmin: async () => ({ isAdmin: admin, identity: { uid: "admin" } }) };
  const original = Module.prototype.require;
  let api;
  try {
    Module.prototype.require = function (name) { if (name === "wx-server-sdk") return cloud; if (name === "./adminIdentity") return identity; return original.apply(this, arguments); };
    api = require("../../cloudfunctions/adminRewardApi/index.js");
  } finally { Module.prototype.require = original; }
  const action = { action: "processV3LifetimePerformance", eventId: "ORDER_RECEIVED:o", userId: "forged" };
  assert.strictEqual((await api.main(action, context)).code, "ADMIN_FORBIDDEN");
  admin = true;
  assert.strictEqual((await api.main(action, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  assert.strictEqual(apiDb.data().v3LifetimeContributions.length, 0);
  assert.strictEqual((await api.main(action, context)).success, true);
  assert.strictEqual(apiDb.data().v3LifetimeContributions.length, 2);
  console.log("V3 lifetime performance transaction tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
