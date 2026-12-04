const assert = require("assert");
const Module = require("module");
const { itemHash } = require("../../cloudfunctions/shared/v3-weekly-snapshot-stage");
let authorized = false, query, writes = 0;
const rows = [
  { _id: "a", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "SIMULATED_POSTED", settlementDate: "2026-11-11", type: "DIRECT", beneficiaryMemberId: "member", amountFen: 100, privateField: "hidden" },
  { _id: "b", domain: "V3", fundDomain: "REAL", isTestData: false, status: "SIMULATED_POSTED", settlementDate: "2026-11-11", amountFen: 200 }
];
const runId = "V3_SIM_WEEK:2026-11-11";
const item = { _id: "V3_SIM_WEEK_ITEM:2026-11-11:0", runId, index: 0,
  domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, type: "DIRECT",
  beneficiaryMemberId: "member", amountFen: 100, eventId: "ORDER_RECEIVED:order", orderId: "order",
  rewardId: "V3_SIM_DIRECT:ORDER_RECEIVED:order", ruleVersion: "V3_FINANCE_20261013_1" };
const run = { _id: runId, domain: item.domain, fundDomain: item.fundDomain, isTestData: true,
  settlementDate: "2026-11-11", snapshotDigest: "a".repeat(64), status: "SIMULATION_COMPLETE",
  snapshotVerified: true, itemCount: 1, nextIndex: 1, completedAt: new Date() };
item.itemHash = itemHash(item, run.snapshotDigest);
run.itemHashes = [item.itemHash];
Object.assign(rows[0], { _id: `V3_SIM_WEEK_POSTED:${item.rewardId}`, runId, itemId: item._id,
  itemHash: item.itemHash, eventId: item.eventId, rewardId: item.rewardId });
const reward = { ...item, _id: item.rewardId, settlementDate: run.settlementDate, status: "PENDING_WEEKLY_SETTLEMENT" };
const source = { _id: reward._id, domain: reward.domain, fundDomain: reward.fundDomain, eventId: reward.eventId,
  beneficiaryMemberId: reward.beneficiaryMemberId, amountFen: reward.amountFen, settlementDate: run.settlementDate };
const evidence = { v3SimulatedWeeklyItems: [item], v3SimulatedWeeklyRuns: [run], v3SimulatedDirectRewards: [reward], v3SimulatedDirectSources: [source] };
const db = { command: { in: (values) => values }, collection(name) {
  if (name !== "v3SimulatedWeeklyPosted") {
    assert.ok(evidence[name], name);
    return { where: ({ _id }) => ({ limit: (size) => ({
      get: async () => ({ data: evidence[name].filter((row) => _id.includes(row._id)).slice(0, size) })
    }) }) };
  }
  return { where(filter) {
    query = filter;
    const matched = rows.filter((row) => Object.entries(filter).every(([k, v]) => row[k] === v));
    return { count: async () => ({ total: matched.length }), orderBy(field, direction) {
      assert.strictEqual(field, "_id"); assert.strictEqual(direction, "asc");
      return { skip(offset) { return { limit(size) { return { get: async () => ({ data: matched.slice(offset, offset + size) }) }; } }; } };
    } };
  }, add() { writes++; }, doc() { writes++; } };
} };
const original = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db };
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: authorized, identity: { uid: "admin" } }) };
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminRewardApi/index.js");
} finally { Module.prototype.require = original; }
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
async function main() {
  const input = { action: "listV3SimulatedWeeklyPosted", settlementDate: "2026-11-11", fundDomain: "REAL", pageSize: 500 };
  assert.strictEqual((await api.main(input, ctx)).code, "ADMIN_FORBIDDEN");
  authorized = true;
  assert.strictEqual((await api.main(input, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  assert.strictEqual((await api.main({ ...input, settlementDate: "2026-11-10" }, ctx)).code, "INVALID_SETTLEMENT_DATE");
  const result = await api.main(input, ctx);
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.total, 1);
  assert.strictEqual(result.data.pageSize, 100);
  assert.strictEqual(result.data.list[0].privateField, undefined);
  assert.strictEqual(result.data.list[0].simulationStatus, "COMPLETE");
  rows[0].amountFen++;
  const inconsistent = await api.main(input, ctx);
  assert.strictEqual(inconsistent.data.total, 1);
  assert.strictEqual(inconsistent.data.list[0].simulationStatus, "UNVERIFIED");
  rows[0].amountFen--;
  source.amountFen++;
  assert.strictEqual((await api.main(input, ctx)).data.list[0].simulationStatus, "UNVERIFIED");
  source.amountFen--;
  evidence.v3SimulatedDirectRewards = [];
  assert.strictEqual((await api.main(input, ctx)).data.list[0].simulationStatus, "UNVERIFIED");
  evidence.v3SimulatedDirectRewards = [reward];
  evidence.v3SimulatedWeeklyItems = [];
  assert.strictEqual((await api.main(input, ctx)).data.list[0].simulationStatus, "UNVERIFIED");
  assert.strictEqual(query.fundDomain, "TEST_SIMULATION");
  assert.strictEqual(query.isTestData, true);
  assert.strictEqual(writes, 0);
  console.log("Weekly simulated list: TEST/admin/date/domain checks and read-only projection passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
