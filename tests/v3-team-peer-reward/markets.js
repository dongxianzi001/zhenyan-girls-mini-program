const assert = require("assert");
const Module = require("module");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
let grades = []; let buyerLevel = "MEMBER";
const original = Module.prototype.require; let market;
try { Module.prototype.require = function (name) {
  if (name === "./v3-grade-history") return { async resolveV3GradesAt({ memberIds }) { assert.deepStrictEqual(memberIds, ["V3_MEMBER:buyer", ...grades.map((x) => x.memberId)]); return [{ memberId: "V3_MEMBER:buyer", level: buyerLevel }, ...grades]; } };
  return original.apply(this, arguments);
}; market = require("../../cloudfunctions/shared/v3-simulated-markets"); }
finally { Module.prototype.require = original; }
const nodes = (levels) => levels.map((level, i) => ({ memberId: `V3_MEMBER:${i}`, level }));
assert.deepStrictEqual(market.eligibleMarketAncestors(nodes(["CITY", "CITY", "PROVINCE"])).map((x) => x.level), ["CITY", "PROVINCE"]);
assert.deepStrictEqual(market.eligibleMarketAncestors(nodes(["PROVINCE", "DISTRICT"])).map((x) => x.level), ["PROVINCE", "DISTRICT"]);
assert.deepStrictEqual(market.eligibleMarketAncestors(nodes(["CITY", "MEMBER", "CITY"])).map((x) => x.level), ["CITY"]);
assert.throws(() => market.eligibleMarketAncestors(nodes(["CITY", "PROVINCE", "CITY"])), /V3_MARKET_COMPLEX_UNRESOLVED/);
function fixture(receivedAt) {
  const shippedAt = new Date(receivedAt.getTime() - 7 * 86400000); const eventId = "ORDER_RECEIVED:order";
  return { v3EconomicEvents: [{ _id: eventId, domain: "V3", type: "ORDER_RECEIVED", orderId: "order", baseline: "V3-BUSINESS-BASELINE-20261031-REV2",
    buyerMemberId: "V3_MEMBER:buyer", buyerUserId: "buyer", amountFen: 45000, receivedAt, ancestorMemberIds: grades.map((x) => x.memberId),
    packageCode: "MASK", performanceConfigSnapshot: { teamPerformanceEligible: true } }],
  orders: [{ _id: "order", economicDomain: "V3", businessBaseline: "V3-BUSINESS-BASELINE-20261031-REV2", status: "RECEIVED",
    buyerMemberId: "V3_MEMBER:buyer", buyerUserId: "buyer", goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0,
    paymentReview: { status: "CONFIRMED" }, paidAt: shippedAt, shippedAt, receivedAt, packageCode: "MASK",
    performanceConfigSnapshot: { teamPerformanceEligible: true }, items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }] }],
  v3SimulatedMarketSources: [], v3SimulatedTeamRewards: [], wallets: [{ _id: "old", availableFen: 123 }] };
}
function database(seed, failCollection) { let state = structuredClone(seed); const collection = (data, name) => { let filter = {}; const c = { where(q) { filter = q; return c; },
  limit() { return c; }, async get() { return { data: (data[name] || []).filter((row) => row._id === filter._id) }; },
  async add({ data: value }) { if (name === failCollection) throw new Error("write failed"); data[name].push(value); } }; return c; };
  return { serverDate: () => new Date(), data: () => structuredClone(state), collection: (name) => collection(state, name),
    async runTransaction(fn) { const copy = structuredClone(state); const result = await fn({ collection: (name) => collection(copy, name) }); state = copy; return { result }; } };
}
async function main() {
  grades = nodes(["CITY", "CITY", "PROVINCE"]); let db = database(fixture(new Date("2026-10-26T12:00:00Z")));
  const args = { db, eventId: "ORDER_RECEIVED:order", runtimeContext: ctx };
  await assert.rejects(market.recordSimulatedMarkets({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  assert.strictEqual((await market.recordSimulatedMarkets(args)).recipientCount, 2);
  const row = db.data().v3SimulatedMarketSources[0];
  assert.strictEqual(row.fundDomain, "TEST_SIMULATION"); assert.strictEqual(row.isTestData, true);
  assert.strictEqual(row.month, "2026-10"); assert.strictEqual(row.weeklyStatus, "READY");
  assert.deepStrictEqual(db.data().v3SimulatedTeamRewards.map((reward) => [reward.level, reward.amountFen, reward.fundDomain]),
    [["CITY", 2250, "TEST_SIMULATION"], ["PROVINCE", 3600, "TEST_SIMULATION"]]);
  assert.strictEqual((await market.recordSimulatedMarkets(args)).reason, "ALREADY_PROCESSED");
  for (const [field, value] of Object.entries({ type: "DIRECT", orderId: "other", status: "PAID", isTestData: false })) {
    const changed = db.data(); changed.v3SimulatedTeamRewards[0][field] = value;
    await assert.rejects(market.recordSimulatedMarkets({ ...args, db: database(changed) }), { code: "V3_MARKET_SOURCE_INCONSISTENT" });
  }
  const missingFlag = db.data(); delete missingFlag.v3SimulatedMarketSources[0].teamRewardsRequired;
  await assert.rejects(market.recordSimulatedMarkets({ ...args, db: database(missingFlag) }), { code: "V3_MARKET_SOURCE_INCONSISTENT" });
  assert.deepStrictEqual(db.data().wallets, [{ _id: "old", availableFen: 123 }]);
  for (const eligible of [true, false]) {
    const data = fixture(new Date("2026-10-26T12:00:00Z"));
    const event = data.v3EconomicEvents[0], order = data.orders[0];
    const performance = { teamPerformanceEligible: eligible, agentUpgradeEligible: true, directRecruitEligible: false };
    const reward = { directEligible: true };
    order.packageCode = event.packageCode = "NEW_PACKAGE"; order.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
    order.performanceConfigSnapshot = event.performanceConfigSnapshot = { ...performance };
    order.rewardConfigSnapshot = event.rewardConfigSnapshot = { ...reward };
    Object.assign(order.items[0], { productId: "p", performanceConfigSnapshot: { ...performance }, rewardConfigSnapshot: { ...reward } });
    const testDb = database(data);
    assert.strictEqual((await market.recordSimulatedMarkets({ ...args, db: testDb })).recipientCount, eligible ? 2 : 0);
    assert.strictEqual(testDb.data().v3SimulatedTeamRewards.length, eligible ? 2 : 0);
    assert.strictEqual((await market.recordSimulatedMarkets({ ...args, db: testDb })).reason, "ALREADY_PROCESSED");
    data.orders[0].items[0].performanceConfigSnapshot.teamPerformanceEligible = !eligible;
    await assert.rejects(market.recordSimulatedMarkets({ ...args, db: database(data) }), { code: "V3_MARKET_SOURCE_INVALID" });
  }
  const failure = database(fixture(new Date("2026-10-26T12:00:00Z")), "v3SimulatedTeamRewards");
  await assert.rejects(market.recordSimulatedMarkets({ ...args, db: failure }), /write failed/);
  assert.strictEqual(failure.data().v3SimulatedMarketSources.length, 0);
  db = database(fixture(new Date("2026-10-27T14:00:00Z")));
  assert.strictEqual((await market.recordSimulatedMarkets({ ...args, db })).weeklyStatus, "READY");
  assert.strictEqual(db.data().v3SimulatedMarketSources[0].week, "2026-10-28");
  assert.strictEqual(db.data().v3SimulatedTeamRewards.length, 2);
  buyerLevel = "CITY"; grades = nodes(["CITY", "PROVINCE", "CITY"]); db = database(fixture(new Date("2026-10-26T12:00:00Z")));
  await assert.rejects(market.recordSimulatedMarkets({ ...args, db }), { code: "V3_MARKET_COMPLEX_UNRESOLVED" });
  for (const level of ["DISTRICT", "CITY", "PROVINCE"]) {
    buyerLevel = level; grades = nodes([level]); db = database(fixture(new Date("2026-10-26T12:00:00Z")));
    assert.strictEqual((await market.recordSimulatedMarkets({ ...args, db })).recipientCount, 0);
    assert.deepStrictEqual(db.data().v3SimulatedMarketSources[0].recipients, []);
    assert.strictEqual(db.data().v3SimulatedTeamRewards.length, 0);
    assert.strictEqual((await market.recordSimulatedMarkets({ ...args, db })).reason, "ALREADY_PROCESSED");
  }
  buyerLevel = "CITY"; grades = nodes(["CITY", "PROVINCE"]); db = database(fixture(new Date("2026-10-26T12:00:00Z")));
  assert.strictEqual((await market.recordSimulatedMarkets({ ...args, db })).recipientCount, 1);
  assert.deepStrictEqual(db.data().v3SimulatedMarketSources[0].recipients, [grades[1]]);
  grades = nodes(["DISTRICT", "CITY"]); db = database(fixture(new Date("2026-10-26T12:00:00Z")));
  await assert.rejects(market.recordSimulatedMarkets({ ...args, db }), { code: "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED" });
  buyerLevel = "MEMBER";
  grades = nodes(["CITY", "PROVINCE", "CITY"]); db = database(fixture(new Date("2026-10-26T12:00:00Z")));
  await assert.rejects(market.recordSimulatedMarkets({ ...args, db }), { code: "V3_MARKET_COMPLEX_UNRESOLVED" });
  assert.strictEqual(db.data().v3SimulatedMarketSources.length, 0);
  console.log("V3 simulated market source tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
