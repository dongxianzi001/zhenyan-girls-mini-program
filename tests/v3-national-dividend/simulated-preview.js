const assert = require("assert"), Module = require("module");
const month = "2026-10", start = new Date("2026-09-30T16:00:00Z"), receivedAt = new Date("2026-10-18T00:00:00Z"), end = new Date("2026-10-31T16:00:00Z");
const buyer = "V3_MEMBER:buyer", city = "V3_MEMBER:city", province = "V3_MEMBER:province", eventId = "ORDER_RECEIVED:o", amount = 10945000;
const baseline = "V3-BUSINESS-BASELINE-20261031-REV2", config = { teamPerformanceEligible: true };
let data = {
  v3MonthlyPromotionControl: [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true, businessStartAt: start }],
  v3ReceiptMonths: [{ _id: `V3_RECEIPT_MONTH:${month}`, domain: "V3", month, status: "CLOSED", revision: 1, closedAt: end }],
  v3EconomicEvents: [{ _id: eventId, domain: "V3", type: "ORDER_RECEIVED", baseline, orderId: "o", buyerMemberId: buyer, buyerUserId: "buyer", ancestorMemberIds: [city, province], amountFen: amount, packageCode: "PRINCIPAL", receivedAt, performanceConfigSnapshot: config }],
  orders: [{ _id: "o", economicDomain: "V3", businessBaseline: baseline, status: "RECEIVED", buyerMemberId: buyer, buyerUserId: "buyer", goodsAmountFen: amount, payAmountFen: amount, freightFen: 0, paymentReview: { status: "CONFIRMED" }, paidAt: new Date("2026-10-09T00:00:00Z"), shippedAt: new Date("2026-10-10T00:00:00Z"), receivedAt, packageCode: "PRINCIPAL", items: [{ productType: "PACKAGE", priceFen: 995000, quantity: 11, subtotalFen: amount }], performanceConfigSnapshot: config }],
  v3SimulatedNationalSales: [{ _id: `V3_SIM_N:${eventId}`, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId, orderId: "o", month, amountFen: amount, receivedAt }],
  v3SimulatedMarketSources: [{ _id: `V3_SIM_MARKETS:${eventId}`, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId, orderId: "o", buyerMemberId: buyer, month, amountFen: amount, receivedAt, teamRewardsRequired: true, recipients: [{ memberId: city, level: "CITY" }, { memberId: province, level: "PROVINCE" }] }],
  v3EconomicTasks: ["NATIONAL_SIMULATION", "MARKET_SIMULATION"].map((kind) => ({ _id: `V3_TASK:${kind}:${eventId}`, domain: "V3", kind, eventId, status: "DONE" }))
};
const bound = (kind) => (value) => ({ [kind]: value, and(other) { return { range: [this, other] }; } });
const db = { command: { gt: bound("gt"), gte: bound("gte"), lt: bound("lt"), lte: bound("lte") }, collection(name) { let query = {}, limit = 100;
  const q = { where(value) { query = value; return q; }, orderBy() { return q; }, limit(value) { limit = value; return q; },
    async get() { return { data: (data[name] || []).filter((row) => Object.entries(query).every(([key, value]) => value && value.range ? (value.range[0].gt ? row[key] > value.range[0].gt : row[key] >= value.range[0].gte) && (value.range[1].lt ? row[key] < value.range[1].lt : row[key] <= value.range[1].lte) : value && value.gt ? row[key] > value.gt : row[key] === value)).sort((a, b) => a._id < b._id ? -1 : 1).slice(0, limit) }; } };
  return q;
} };
const original = Module.prototype.require; let preview, sameLevel = false;
try { Module.prototype.require = function (name) { if (name === "./v3-grade-history") return { resolveV3GradesAt: async () => sameLevel ? [{ memberId: buyer, level: "CITY" }, { memberId: city, level: "CITY" }] : [{ memberId: buyer, level: "MEMBER" }, { memberId: city, level: "CITY" }, { memberId: province, level: "PROVINCE" }] }; return original.apply(this, arguments); }; preview = require("../../cloudfunctions/shared/v3-national-simulated-preview").previewSimulatedNationalMonth; }
finally { Module.prototype.require = original; }
async function main() {
  const args = { db, month, now: end, runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" } };
  const before = structuredClone(data), result = await preview(args);
  assert.strictEqual(result.salesFen, amount);
  assert.strictEqual(result.eventCount, 1);
  assert.strictEqual(result.fundDomain, "TEST_SIMULATION");
  assert.deepStrictEqual(result.members.map((m) => [m.memberId, m.monthlyPerformanceFen]), [[city, amount], [province, amount]]);
  assert.strictEqual(result.poolAFen, 109450); assert.strictEqual(result.poolBFen, 109450);
  assert.strictEqual(result.allocations.reduce((sum, row) => sum + row.totalFen, 0), 218900);
  assert.deepStrictEqual(data, before);
  sameLevel = true; data = structuredClone(before);
  data.v3EconomicEvents[0].ancestorMemberIds = [city]; data.v3SimulatedMarketSources[0].recipients = [];
  const selfPurchase = await preview(args);
  assert.strictEqual(selfPurchase.salesFen, amount);
  assert.deepStrictEqual(selfPurchase.members, []);
  sameLevel = false;
  for (const teamPerformanceEligible of [true, false]) {
    data = structuredClone(before);
    const event = data.v3EconomicEvents[0], order = data.orders[0];
    const performance = { teamPerformanceEligible, agentUpgradeEligible: true, directRecruitEligible: false }, reward = { directEligible: false };
    event.packageCode = order.packageCode = "NEW_PACKAGE"; order.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
    event.performanceConfigSnapshot = order.performanceConfigSnapshot = { ...performance };
    event.rewardConfigSnapshot = order.rewardConfigSnapshot = { ...reward };
    Object.assign(order.items[0], { productId: "p", performanceConfigSnapshot: { ...performance }, rewardConfigSnapshot: { ...reward } });
    if (!teamPerformanceEligible) data.v3SimulatedMarketSources[0].recipients = [];
    const configured = await preview(args);
    assert.strictEqual(configured.salesFen, amount);
    assert.strictEqual(configured.members.length, teamPerformanceEligible ? 2 : 0);
    order.items[0].performanceConfigSnapshot.teamPerformanceEligible = !teamPerformanceEligible;
    await assert.rejects(preview(args), { code: "V3_N_ORDER_INVALID" });
  }
  data = structuredClone(before);
  data.v3ReceiptMonths[0].closedAt = new Date(end.getTime() + 1);
  await assert.rejects(preview(args), { code: "V3_N_MONTH_NOT_FENCED" });
  data.v3ReceiptMonths[0].closedAt = end;
  data.v3SimulatedMarketSources[0].teamRewardsRequired = false;
  await assert.rejects(preview(args), { code: "V3_N_MARKET_INVALID" });
  data.v3SimulatedMarketSources[0].teamRewardsRequired = true;
  data.v3EconomicEvents[0].amountFen = 45000; data.v3EconomicEvents[0].packageCode = "MASK";
  Object.assign(data.orders[0], { goodsAmountFen: 45000, payAmountFen: 45000, packageCode: "MASK", items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }] });
  data.v3SimulatedNationalSales[0].amountFen = 45000; data.v3SimulatedMarketSources[0].amountFen = 45000;
  const belowThreshold = await preview(args);
  assert.deepStrictEqual(belowThreshold.allocations, []);
  assert.strictEqual(belowThreshold.unallocatedAFen, 450);
  assert.strictEqual(belowThreshold.unallocatedBFen, 450);
  data = structuredClone(before);
  data.v3SimulatedMarketSources[0].recipients.push({ memberId: city, level: "CITY" });
  await assert.rejects(preview(args), { code: "V3_N_MARKET_INVALID" });
  data = structuredClone(before);
  data.v3EconomicTasks[1].status = "PENDING";
  await assert.rejects(preview(args), { code: "V3_N_TASK_INCOMPLETE" });
  data.v3EconomicTasks[1].status = "DONE";
  data.v3SimulatedNationalSales[0].fundDomain = "FORMAL";
  await assert.rejects(preview(args), { code: "V3_N_SALE_INVALID" });
  data.v3SimulatedNationalSales[0].fundDomain = "TEST_SIMULATION";
  data.v3ReceiptMonths[0].revision = 2;
  await assert.rejects(preview(args), { code: "V3_N_RECEIPT_COUNT_MISMATCH" });
  await assert.rejects(preview({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  console.log("V3 national TEST simulation preview tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
