// Isolated TEST probe: order and grades are synthetic; only the explicitly
// named probe collection may be written through the real database transaction.
const cloud = require("wx-server-sdk");
const Module = require("module");
const { isTestRuntime } = require("./_shared/test-runtime");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const real = cloud.database();
const physical = "v3SameLevelProbe20261111";
const eventId = "ORDER_RECEIVED:samelevel_probe_20261111";
const buyer = "V3_MEMBER:samelevel_b", parent = "V3_MEMBER:samelevel_a";
const receivedAt = new Date("2026-10-26T12:00:00Z");
const shippedAt = new Date("2026-10-18T12:00:00Z");
const baseline = "V3-BUSINESS-BASELINE-20261031-REV2";
const event = { _id: eventId, domain: "V3", type: "ORDER_RECEIVED", orderId: "samelevel_probe_20261111", baseline,
  buyerMemberId: buyer, buyerUserId: "samelevel_b", amountFen: 45000, receivedAt, ancestorMemberIds: [parent],
  packageCode: "MASK", performanceConfigSnapshot: { teamPerformanceEligible: true } };
const order = { _id: event.orderId, economicDomain: "V3", businessBaseline: baseline, status: "RECEIVED",
  buyerMemberId: buyer, buyerUserId: event.buyerUserId, goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0,
  paymentReview: { status: "CONFIRMED" }, paidAt: shippedAt, shippedAt, receivedAt, packageCode: "MASK",
  performanceConfigSnapshot: { teamPerformanceEligible: true }, items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }] };
const original = Module._load; let record;
try {
  Module._load = function (name, parentModule, isMain) {
    if (name === "./v3-grade-history") return { resolveV3GradesAt: async () => [{ memberId: buyer, level: "CITY" }, { memberId: parent, level: "CITY" }] };
    return original.apply(this, arguments);
  };
  record = require("./_shared/v3-simulated-markets").recordSimulatedMarkets;
} finally { Module._load = original; }
function collection(base, name) {
  if (name === "v3EconomicEvents" || name === "orders") {
    const value = name === "orders" ? order : event;
    return { where(query) { return { limit() { return { async get() { return { data: query._id === value._id ? [value] : [] }; } }; } }; } };
  }
  if (!["v3SimulatedMarketSources", "v3SimulatedTeamRewards"].includes(name)) throw Error("PROBE_COLLECTION_FORBIDDEN");
  const target = base.collection(physical);
  return { where(query) { return target.where({ ...query, probeCollection: name }); },
    add({ data }) { return target.add({ data: { ...data, probeCollection: name } }); } };
}
const adapter = { serverDate: () => real.serverDate(), collection: (name) => collection(real, name),
  runTransaction: (fn) => real.runTransaction((tx) => fn({ collection: (name) => collection(tx, name) })) };
exports.main = async (input = {}, context = {}) => {
  if (!isTestRuntime(process.env, context) || input.Type !== "Timer" || !process.env.PROBE_TOKEN || input.Message !== process.env.PROBE_TOKEN) return { success: false, code: "PROBE_DENIED" };
  try {
    const args = { db: adapter, eventId, runtimeContext: context };
    const first = await record(args), second = await record(args);
    const source = await collection(real, "v3SimulatedMarketSources").where({ _id: `V3_SIM_MARKETS:${eventId}` }).limit(1).get();
    const reward = await collection(real, "v3SimulatedTeamRewards").where({ _id: `V3_SIM_TEAM:${eventId}:${parent}` }).limit(1).get();
    const row = source.data[0];
    return { success: !!row && first.recipientCount === 0 && second.reason === "ALREADY_PROCESSED"
      && row.fundDomain === "TEST_SIMULATION" && row.isTestData === true && row.recipients.length === 0 && reward.data.length === 0,
      firstCreated: first.created, secondReason: second.reason, recipientCount: row && row.recipients.length, teamRewardCount: reward.data.length };
  } catch (error) { return { success: false, code: String(error.code || "PROBE_FAILED") }; }
};
