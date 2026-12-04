const assert = require("assert");
const { postSimulatedWeeklyItem } = require("../../cloudfunctions/shared/v3-weekly-simulated-post");
const { itemHash } = require("../../cloudfunctions/shared/v3-weekly-snapshot-stage");
const { completeSimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-simulated-complete");
const { evidenceHash, directEvidenceHash } = require("../../cloudfunctions/shared/v3-weekly-evidence");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" }, week = "2026-10-28", runId = `V3_SIM_WEEK:${week}`;
const received = new Date("2026-10-27T13:00:00Z"), shipped = new Date("2026-10-20T13:00:00Z"), closed = new Date("2026-10-27T14:00:00.001Z"), started = new Date("2026-10-20T14:00:00Z");
const baseline = "V3-BUSINESS-BASELINE-20261031-REV2", eventId = "ORDER_RECEIVED:o", beneficiary = "V3_MEMBER:p", digest = "a".repeat(64);
function initial() {
  const common = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId, orderId: "o", beneficiaryMemberId: beneficiary, settlementDate: week, status: "PENDING_WEEKLY_SETTLEMENT", ruleVersion: "V3_FINANCE_20261013_1" };
  const rows = [{ rewardId: `V3_SIM_DIRECT:${eventId}`, type: "DIRECT", eventId, orderId: "o", beneficiaryMemberId: beneficiary, level: null, amountFen: 9000, ruleVersion: common.ruleVersion },
    { rewardId: `V3_SIM_TEAM:${eventId}:${beneficiary}`, type: "TEAM", eventId, orderId: "o", beneficiaryMemberId: beneficiary, level: "CITY", amountFen: 2250, ruleVersion: common.ruleVersion }];
  const state = {
    v3SimulatedWeeklyRuns: [{ _id: runId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "VERIFIED", snapshotVerified: true, settlementDate: week,
      snapshotDigest: digest, itemCount: 2, nextIndex: 0, directCount: 1, teamCount: 1, directTotalFen: 9000, teamTotalFen: 2250,
      itemHashes: rows.map((row) => itemHash(row, digest)), fenceRevision: 1, fenceClosedAt: closed, fenceStartedAt: started }],
    v3SimulatedWeeklyItems: rows.map((row, index) => ({ ...row, _id: `V3_SIM_WEEK_ITEM:${week}:${index}`, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "PREPARING", runId, index, itemHash: itemHash(row, digest) })),
    v3ReceiptWeeks: [{ _id: `V3_RECEIPT_WEEK:${week}`, domain: "V3", week, status: "CLOSED", revision: 1, boundaryCount: 0, closedAt: closed }],
    v3WeeklySettlementControl: [{ _id: "V3_WEEK_CONTROL", domain: "V3", receiptWritersFenced: true, previousInstancesDrained: true, fenceStartedAt: started }],
    v3EconomicEvents: [{ _id: eventId, domain: "V3", type: "ORDER_RECEIVED", orderId: "o", baseline, buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", ancestorMemberIds: [beneficiary], amountFen: 45000,
      receivedAt: received, packageCode: "MASK", rewardConfigSnapshot: { directEligible: true }, performanceConfigSnapshot: { teamPerformanceEligible: true } }],
    orders: [{ _id: "o", economicDomain: "V3", status: "RECEIVED", businessBaseline: baseline, buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0,
      paymentReview: { status: "CONFIRMED" }, paidAt: shipped, shippedAt: shipped, receivedAt: received, packageCode: "MASK", items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }],
      rewardConfigSnapshot: { directEligible: true }, performanceConfigSnapshot: { teamPerformanceEligible: true } }],
    v3EconomicTasks: ["DIRECT_SIMULATION", "MARKET_SIMULATION"].map((kind) => ({ _id: `V3_TASK:${kind}:${eventId}`, domain: "V3", eventId, kind, status: "DONE" })),
    v3SimulatedDirectSources: [{ _id: rows[0].rewardId, domain: "V3", fundDomain: "TEST_SIMULATION", eventId, beneficiaryMemberId: beneficiary, amountFen: 9000, settlementDate: week }],
    v3SimulatedDirectRewards: [{ ...common, _id: rows[0].rewardId, type: "DIRECT", amountFen: 9000 }],
    v3SimulatedMarketSources: [{ _id: `V3_SIM_MARKETS:${eventId}`, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId, orderId: "o", buyerMemberId: "V3_MEMBER:b", amountFen: 45000, receivedAt: received,
      week, weeklyStatus: "READY", teamRewardsRequired: true, recipients: [{ memberId: beneficiary, level: "CITY" }] }],
    v3SimulatedTeamRewards: [{ ...common, _id: rows[1].rewardId, type: "TEAM", level: "CITY", amountFen: 2250 }],
    v3SimulatedWeeklyPosted: [], v3SimulatedDirectWeeklyRuns: [], v3SimulatedDirectWeeklyItems: [], wallets: [{ _id: "old", availableFen: 100 }]
  };
  const evidence = evidenceHash(state.v3EconomicEvents[0], state.orders[0], state.v3SimulatedMarketSources[0].recipients);
  for (const item of state.v3SimulatedWeeklyItems) { item.evidenceHash = evidence; item.itemHash = itemHash(item, digest); }
  state.v3SimulatedWeeklyRuns[0].itemHashes = state.v3SimulatedWeeklyItems.map((item) => item.itemHash);
  return state;
}
function database() {
  let state = initial(), failUpdate = false;
  return { serverDate: () => new Date("2026-10-28T00:00:00Z"), state: () => structuredClone(state), mutate: (fn) => fn(state), failUpdate: () => { failUpdate = true; },
    collection: (name) => ({ where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: state[name].filter((r) => r._id === _id) }) }) }) }),
    async runTransaction(callback) {
      const copy = structuredClone(state);
      const tx = { collection(name) { return {
        where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: copy[name].filter((r) => r._id === _id) }) }) }),
        add: async ({ data }) => { if (copy[name].some((r) => r._id === data._id)) throw new Error("duplicate key"); copy[name].push(data); },
        doc: (_id) => ({ update: async ({ data }) => { if (failUpdate) { failUpdate = false; throw new Error("simulated interruption"); } Object.assign(copy[name].find((r) => r._id === _id), data); } })
      }; } };
      const result = await callback(tx); state = copy; return { result };
    } };
}
async function main() {
  const db = database(), args = { db, settlementDate: week, index: 0, now: new Date("2026-10-27T16:00:00Z"), runtimeContext: context };
  const independentDb = database();
  independentDb.mutate((s) => {
    const item = s.v3SimulatedWeeklyItems[0];
    item.evidenceHash = directEvidenceHash(s.v3EconomicEvents[0], s.orders[0]);
    item.itemHash = itemHash(item, digest);
    s.v3SimulatedWeeklyRuns[0].itemHashes[0] = item.itemHash;
    s.v3SimulatedMarketSources = [];
  });
  assert.strictEqual((await postSimulatedWeeklyItem({ ...args, db: independentDb })).posted, true);
  assert.strictEqual((await postSimulatedWeeklyItem({ ...args, db: independentDb })).reason, "ALREADY_POSTED");
  assert.deepStrictEqual(independentDb.state().wallets, [{ _id: "old", availableFen: 100 }]);
  await assert.rejects(postSimulatedWeeklyItem({ ...args, db: independentDb, index: 1 }), { code: "V3_WEEK_SOURCE_INVALID" });
  const tamperedDb = database();
  tamperedDb.mutate((s) => {
    const item = s.v3SimulatedWeeklyItems[0];
    item.evidenceHash = directEvidenceHash(s.v3EconomicEvents[0], s.orders[0]);
    item.itemHash = itemHash(item, digest);
    s.v3SimulatedWeeklyRuns[0].itemHashes[0] = item.itemHash;
    s.v3SimulatedMarketSources = [];
    s.v3SimulatedDirectSources[0].amountFen++;
  });
  await assert.rejects(postSimulatedWeeklyItem({ ...args, db: tamperedDb }), { code: "V3_WEEK_SOURCE_INVALID" });
  assert.strictEqual(tamperedDb.state().v3SimulatedWeeklyPosted.length, 0);
  const reusedDb = database();
  reusedDb.mutate((s) => {
    const item = { ...s.v3SimulatedWeeklyItems[0], _id: "independent-item", runId: `V3_SIM_DIRECT_WEEK:${week}`, index: 0 };
    item.evidenceHash = directEvidenceHash(s.v3EconomicEvents[0], s.orders[0]);
    item.itemHash = itemHash(item, digest);
    s.v3SimulatedDirectWeeklyItems.push(item);
    s.v3SimulatedDirectWeeklyRuns.push({ _id: item.runId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
      status: "VERIFIED", snapshotVerified: true, settlementDate: week, snapshotDigest: digest, itemCount: 1, nextIndex: 1, itemHashes: [item.itemHash] });
    s.v3SimulatedWeeklyPosted.push({ _id: `V3_SIM_WEEK_POSTED:${item.rewardId}`, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
      status: "SIMULATED_POSTED", type: "DIRECT", runId: item.runId, itemId: item._id, itemHash: item.itemHash,
      rewardId: item.rewardId, eventId, beneficiaryMemberId: beneficiary, amountFen: item.amountFen, settlementDate: week });
  });
  assert.strictEqual((await postSimulatedWeeklyItem({ ...args, db: reusedDb })).reason, "ALREADY_POSTED_BY_DIRECT");
  assert.strictEqual((await postSimulatedWeeklyItem({ ...args, db: reusedDb })).reason, "ALREADY_POSTED");
  assert.strictEqual(reusedDb.state().v3SimulatedWeeklyPosted.length, 1);
  assert.strictEqual((await postSimulatedWeeklyItem({ ...args, db: reusedDb, index: 1 })).posted, true);
  assert.strictEqual((await completeSimulatedWeek({ ...args, db: reusedDb })).completed, true);
  assert.strictEqual(reusedDb.state().v3SimulatedWeeklyPosted.length, 2);
  const configuredDb = database();
  configuredDb.mutate((s) => {
    const event = s.v3EconomicEvents[0], order = s.orders[0];
    const performance = { teamPerformanceEligible: true, agentUpgradeEligible: true, directRecruitEligible: false };
    const reward = { directEligible: true };
    event.packageCode = order.packageCode = "NEW_PACKAGE"; order.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
    event.performanceConfigSnapshot = order.performanceConfigSnapshot = { ...performance };
    event.rewardConfigSnapshot = order.rewardConfigSnapshot = { ...reward };
    Object.assign(order.items[0], { productId: "p", performanceConfigSnapshot: { ...performance }, rewardConfigSnapshot: { ...reward } });
    const hash = evidenceHash(event, order, s.v3SimulatedMarketSources[0].recipients);
    for (const item of s.v3SimulatedWeeklyItems) { item.evidenceHash = hash; item.itemHash = itemHash(item, digest); }
    s.v3SimulatedWeeklyRuns[0].itemHashes = s.v3SimulatedWeeklyItems.map((item) => item.itemHash);
  });
  assert.strictEqual((await postSimulatedWeeklyItem({ ...args, db: configuredDb })).posted, true);
  assert.strictEqual((await postSimulatedWeeklyItem({ ...args, db: configuredDb, index: 1 })).posted, true);
  assert.deepStrictEqual(configuredDb.state().wallets, [{ _id: "old", availableFen: 100 }]);
  await assert.rejects(postSimulatedWeeklyItem({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(postSimulatedWeeklyItem({ ...args, index: 1 }), { code: "V3_WEEK_POST_OUT_OF_ORDER" });
  db.mutate((s) => { s.v3SimulatedDirectRewards[0].fundDomain = "FORMAL"; });
  await assert.rejects(postSimulatedWeeklyItem(args), { code: "V3_WEEK_SOURCE_INVALID" });
  db.mutate((s) => { s.v3SimulatedDirectRewards[0].fundDomain = "TEST_SIMULATION"; });
  db.mutate((s) => { s.v3EconomicEvents[0].ancestorMemberIds.push("V3_MEMBER:extra"); });
  await assert.rejects(postSimulatedWeeklyItem(args), { code: "V3_WEEK_SOURCE_INVALID" });
  db.mutate((s) => { s.v3EconomicEvents[0].ancestorMemberIds.pop(); });
  db.mutate((s) => { s.orders[0].paidAt = new Date(shipped.getTime() - 1000); });
  await assert.rejects(postSimulatedWeeklyItem(args), { code: "V3_WEEK_SOURCE_INVALID" });
  db.mutate((s) => { s.orders[0].paidAt = shipped; });
  db.mutate((s) => { s.v3SimulatedMarketSources[0].recipients.push({ memberId: "V3_MEMBER:extra", level: "DISTRICT" }); });
  await assert.rejects(postSimulatedWeeklyItem(args), { code: "V3_WEEK_SOURCE_INVALID" });
  db.mutate((s) => { s.v3SimulatedMarketSources[0].recipients.pop(); });
  db.mutate((s) => { s.orders[0].performanceConfigSnapshot.teamPerformanceEligible = false; });
  await assert.rejects(postSimulatedWeeklyItem(args), { code: "V3_WEEK_SOURCE_INVALID" });
  db.mutate((s) => { s.orders[0].performanceConfigSnapshot.teamPerformanceEligible = true; });
  db.failUpdate(); await assert.rejects(postSimulatedWeeklyItem(args), /simulated interruption/);
  assert.strictEqual(db.state().v3SimulatedWeeklyPosted.length, 0); assert.strictEqual(db.state().v3SimulatedWeeklyRuns[0].nextIndex, 0);
  assert.strictEqual((await postSimulatedWeeklyItem(args)).posted, true);
  assert.strictEqual((await postSimulatedWeeklyItem(args)).reason, "ALREADY_POSTED");
  db.mutate((s) => { s.v3SimulatedWeeklyItems[1].amountFen++; });
  await assert.rejects(postSimulatedWeeklyItem({ ...args, index: 1 }), { code: "V3_WEEK_ITEM_INVALID" });
  db.mutate((s) => { s.v3SimulatedWeeklyItems[1].amountFen--; });
  assert.strictEqual((await postSimulatedWeeklyItem({ ...args, index: 1 })).posted, true);
  assert.strictEqual(db.state().v3SimulatedWeeklyPosted.length, 2);
  assert(db.state().v3SimulatedWeeklyPosted.every((r) => r.isTestData === true && r.fundDomain === "TEST_SIMULATION" && r.status === "SIMULATED_POSTED"));
  assert.deepStrictEqual(db.state().wallets, [{ _id: "old", availableFen: 100 }]);
  console.log("V3 simulated weekly posting tests passed");
}
if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
module.exports = { initial, database };
