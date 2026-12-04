const assert = require("assert");
const Module = require("module");
let scan, buyerLevel = "MEMBER";
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "./v3-grade-history") return { resolveV3GradesAt: async ({ memberIds }) => memberIds.map((id) => ({ memberId: id, level: id === "V3_MEMBER:p" ? "CITY" : buyerLevel })) };
    return original.apply(this, arguments);
  };
  scan = require("../../cloudfunctions/shared/v3-weekly-source-scan").scanSimulatedWeek;
} finally { Module.prototype.require = original; }
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const received = new Date("2026-10-27T13:00:00Z"), shipped = new Date("2026-10-20T13:00:00Z");
const baseline = "V3-BUSINESS-BASELINE-20261031-REV2", id = "ORDER_RECEIVED:o";
function fixture() {
  const common = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId: id, orderId: "o", settlementDate: "2026-10-28", status: "PENDING_WEEKLY_SETTLEMENT", ruleVersion: "V3_FINANCE_20261013_1" };
  return {
    v3WeeklySettlementControl: [{ _id: "V3_WEEK_CONTROL", domain: "V3", receiptWritersFenced: true, previousInstancesDrained: true, fenceStartedAt: new Date("2026-10-20T14:00:00Z") }],
    v3ReceiptWeeks: [{ _id: "V3_RECEIPT_WEEK:2026-10-28", domain: "V3", week: "2026-10-28", status: "CLOSED", revision: 1, boundaryCount: 0, closedAt: new Date("2026-10-27T14:00:00.001Z") }],
    v3EconomicEvents: [{ _id: id, domain: "V3", type: "ORDER_RECEIVED", orderId: "o", buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", ancestorMemberIds: ["V3_MEMBER:p"], amountFen: 45000,
      receivedAt: received, baseline, packageCode: "MASK", rewardConfigSnapshot: { directEligible: true }, performanceConfigSnapshot: { teamPerformanceEligible: true }, marketTaskRequired: true }],
    orders: [{ _id: "o", economicDomain: "V3", status: "RECEIVED", businessBaseline: baseline, buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0,
      paymentReview: { status: "CONFIRMED" }, paidAt: shipped, shippedAt: shipped, receivedAt: received, packageCode: "MASK", items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }],
      rewardConfigSnapshot: { directEligible: true }, performanceConfigSnapshot: { teamPerformanceEligible: true } }],
    v3EconomicTasks: ["DIRECT_SIMULATION", "MARKET_SIMULATION"].map((kind) => ({ _id: `V3_TASK:${kind}:${id}`, domain: "V3", eventId: id, kind, status: "DONE" })),
    v3SimulatedDirectSources: [{ _id: `V3_SIM_DIRECT:${id}`, domain: "V3", fundDomain: "TEST_SIMULATION", eventId: id, beneficiaryMemberId: "V3_MEMBER:p", amountFen: 9000, settlementDate: "2026-10-28" }],
    v3SimulatedDirectRewards: [{ ...common, _id: `V3_SIM_DIRECT:${id}`, type: "DIRECT", beneficiaryMemberId: "V3_MEMBER:p", amountFen: 9000 }],
    v3SimulatedMarketSources: [{ _id: `V3_SIM_MARKETS:${id}`, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId: id, orderId: "o", buyerMemberId: "V3_MEMBER:b", amountFen: 45000,
      receivedAt: received, week: "2026-10-28", weeklyStatus: "READY", teamRewardsRequired: true, recipients: [{ memberId: "V3_MEMBER:p", level: "CITY" }] }],
    v3SimulatedTeamRewards: [{ ...common, _id: `V3_SIM_TEAM:${id}:V3_MEMBER:p`, type: "TEAM", beneficiaryMemberId: "V3_MEMBER:p", level: "CITY", amountFen: 2250 }]
  };
}
function database(state) {
  function collection(data, name) {
    let query = {}, limit = 100, offset = 0; const sorts = [];
    const matchesQuery = (row, filter) => Object.entries(filter).every(([k, v]) => {
      if (v?.range) return (v.range[0].gt ? row[k] > v.range[0].gt : row[k] >= v.range[0].gte) && (v.range[1].lt ? row[k] < v.range[1].lt : row[k] <= v.range[1].lte);
      if (v?.gt) return row[k] > v.gt;
      if (v?.lte) return row[k] <= v.lte;
      if (v instanceof Date) return row[k] instanceof Date && row[k].getTime() === v.getTime();
      return row[k] === v;
    });
    const matches = (row) => query.or ? query.or.some((filter) => matchesQuery(row, filter)) : matchesQuery(row, query);
    const q = { where(value) { query = value; return q; }, orderBy(key, direction) { sorts.push([key, direction]); return q; },
      skip(value) { offset = value; return q; }, limit(value) { limit = value; return q; },
      async count() { return { total: (data[name] || []).filter(matches).length }; },
      async get() { return { data: (data[name] || []).filter(matches).sort((a, b) => { for (const [key, direction] of sorts) {
        if (a[key] < b[key]) return direction === "desc" ? 1 : -1; if (a[key] > b[key]) return direction === "desc" ? -1 : 1; } return 0; }).slice(offset, offset + limit) }; },
      async update({ data: values }) { let updated = 0; for (const row of data[name]) if (matches(row)) { for (const [key, value] of Object.entries(values)) row[key] = value && value.inc ? row[key] + value.inc : value; updated++; } return { stats: { updated } }; },
      async add({ data: row }) {
        const id = row._id ?? `fixture-${name}-${data[name].length + 1}`;
        if (data[name].some((existing) => existing._id === id)) throw new Error("duplicate key");
        data[name].push({ ...row, _id: id });
        return { _id: id };
      },
      doc(_id) { return { async update({ data: values }) { const row = data[name].find((entry) => entry._id === _id);
        for (const [key, value] of Object.entries(values)) row[key] = value && value.inc ? row[key] + value.inc : value; } }; } };
    return q;
  }
  const bound = (kind) => (value) => ({ [kind]: value, and(other) { return { range: [this, other] }; } });
  return { command: { gt: bound("gt"), gte: bound("gte"), lt: bound("lt"), lte: bound("lte"), inc: (value) => ({ inc: value }), or: (...filters) => ({ or: filters }) }, serverDate: () => new Date("2026-10-28T00:00:00Z"),
    collection: (name) => collection(state, name), async runTransaction(callback) {
      const copy = structuredClone(state), result = await callback({ collection: (name) => collection(copy, name) });
      Object.keys(copy).forEach((key) => { state[key] = copy[key]; }); return { result };
    } };
}
async function main() {
  const state = fixture(), originalState = structuredClone(state);
  const args = { db: database(state), settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"), runtimeContext: context };
  const result = await scan(args);
  assert.deepStrictEqual([result.eventCount, result.directTotalFen, result.teamTotalFen, result.status], [1, 9000, 2250, "PREVIEW_ONLY"]);
  assert.match(result.snapshotDigest, /^[a-f0-9]{64}$/);
  assert.match(result.items[0].evidenceHash, /^[a-f0-9]{64}$/);
  assert.strictEqual(result.items[0].evidenceHash, result.items[1].evidenceHash);
  assert.deepStrictEqual(result.items.map((item) => [item.type, item.beneficiaryMemberId, item.amountFen]), [["DIRECT", "V3_MEMBER:p", 9000], ["TEAM", "V3_MEMBER:p", 2250]]);
  assert.strictEqual((await scan(args)).snapshotDigest, result.snapshotDigest);
  assert.deepStrictEqual(state, originalState);
  buyerLevel = "CITY";
  const sameLevel = fixture(); sameLevel.v3SimulatedMarketSources[0].recipients = []; sameLevel.v3SimulatedTeamRewards = [];
  const sameLevelResult = await scan({ ...args, db: database(sameLevel) });
  assert.strictEqual(sameLevelResult.directTotalFen, 9000);
  assert.strictEqual(sameLevelResult.teamTotalFen, 0);
  assert.deepStrictEqual(sameLevelResult.items.map((item) => item.type), ["DIRECT"]);
  buyerLevel = "MEMBER";
  for (const [instant, expected] of [["2026-10-27T13:59:59.999Z", 1], ["2026-10-27T14:00:00.000Z", 1],
    ["2026-10-27T14:00:00.001Z", 0], ["2026-10-20T14:00:00.000Z", 0]]) {
    const sample = fixture(), at = new Date(instant);
    sample.v3EconomicEvents[0].receivedAt = at; sample.orders[0].receivedAt = at;
    sample.v3SimulatedMarketSources[0].receivedAt = at; sample.v3ReceiptWeeks[0].revision = expected;
    assert.strictEqual((await scan({ ...args, db: database(sample) })).eventCount, expected);
  }
  for (const directEligible of [true, false]) for (const teamEligible of [true, false]) {
    const sample = fixture(); const event = sample.v3EconomicEvents[0], order = sample.orders[0];
    const reward = { directEligible }, performance = { teamPerformanceEligible: teamEligible, agentUpgradeEligible: true, directRecruitEligible: false };
    event.packageCode = order.packageCode = "NEW_PACKAGE"; order.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
    event.rewardConfigSnapshot = order.rewardConfigSnapshot = { ...reward };
    event.performanceConfigSnapshot = order.performanceConfigSnapshot = { ...performance };
    Object.assign(order.items[0], { productId: "p", rewardConfigSnapshot: { ...reward }, performanceConfigSnapshot: { ...performance } });
    if (!directEligible) { sample.v3SimulatedDirectSources[0].beneficiaryMemberId = null; sample.v3SimulatedDirectSources[0].amountFen = 0; sample.v3SimulatedDirectRewards = []; }
    if (!teamEligible) { sample.v3SimulatedMarketSources[0].recipients = []; sample.v3SimulatedTeamRewards = []; }
    const configured = await scan({ ...args, db: database(sample) });
    assert.strictEqual(configured.directCount, directEligible ? 1 : 0);
    assert.strictEqual(configured.teamCount, teamEligible ? 1 : 0);
    order.items[0].performanceConfigSnapshot.teamPerformanceEligible = !teamEligible;
    await assert.rejects(scan({ ...args, db: database(sample) }), { code: "V3_WEEK_ORDER_INVALID" });
  }
  state.orders[0].paidAt = new Date(shipped.getTime() - 1000);
  assert.notStrictEqual((await scan(args)).snapshotDigest, result.snapshotDigest);
  state.orders[0].paidAt = shipped;
  await assert.rejects(scan({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  state.v3ReceiptWeeks[0].revision = 2;
  await assert.rejects(scan(args), { code: "V3_WEEK_RECEIPT_COUNT_MISMATCH" }); state.v3ReceiptWeeks[0].revision = 1;
  state.v3EconomicTasks[0].status = "PENDING";
  await assert.rejects(scan(args), { code: "V3_WEEK_TASK_INCOMPLETE" }); state.v3EconomicTasks[0].status = "DONE";
  state.orders[0].payAmountFen = 1;
  await assert.rejects(scan(args), { code: "V3_WEEK_ORDER_INVALID" }); state.orders[0].payAmountFen = 45000;
  state.v3SimulatedMarketSources[0].recipients[0].level = "DISTRICT";
  await assert.rejects(scan(args), { code: "V3_WEEK_MARKET_INVALID" }); state.v3SimulatedMarketSources[0].recipients[0].level = "CITY";
  state.v3EconomicEvents[0].receivedAt = new Date("2026-10-27T14:00:00Z");
  await assert.rejects(scan(args), { code: "V3_WEEK_ORDER_INVALID" }); state.v3EconomicEvents[0].receivedAt = received;
  state.v3WeeklySettlementControl[0].receiptWritersFenced = false;
  await assert.rejects(scan(args), { code: "V3_WEEK_CONTROL_NOT_READY" }); state.v3WeeklySettlementControl[0].receiptWritersFenced = true;
  for (let i = 0; i < 5101; i++) state.v3EconomicEvents.push({ _id: `z-${String(i).padStart(5, "0")}`, domain: "V3", receivedAt: new Date("2026-11-10T00:00:00Z") });
  assert.strictEqual((await scan(args)).eventCount, 1);
  console.log("V3 weekly source scan tests passed");
}
if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
module.exports = { fixture, database };
