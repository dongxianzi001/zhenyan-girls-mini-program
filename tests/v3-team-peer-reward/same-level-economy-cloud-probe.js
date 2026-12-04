// TEST-only synthetic facts: every database read/write is confined to one
// isolated collection; namespaces are encoded in document IDs.
const cloud = require("wx-server-sdk");
const { isTestRuntime } = require("./_shared/test-runtime");
const { recordV3LifetimePerformance } = require("./_shared/v3-lifetime-performance");
const { createSimulatedDirectReward } = require("./_shared/v3-simulated-direct");
const { recordV3SimulatedNationalSale } = require("./_shared/v3-simulated-national-sales");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const real = cloud.database();
const physical = "v3SameLevelEconomyProbe20261111";
const eventId = "ORDER_RECEIVED:samelevel_economy_probe", buyer = "V3_MEMBER:probe_b", parent = "V3_MEMBER:probe_a";
const receivedAt = new Date("2026-10-26T12:00:00Z"), shippedAt = new Date("2026-10-18T12:00:00Z");
const baseline = "V3-BUSINESS-BASELINE-20261031-REV2";
const event = { _id: eventId, domain: "V3", type: "ORDER_RECEIVED", orderId: "samelevel_economy_probe", baseline,
  buyerMemberId: buyer, buyerUserId: "probe_b", amountFen: 45000, receivedAt, ancestorMemberIds: [parent], packageCode: "MASK",
  performanceConfigSnapshot: { agentUpgradeEligible: true }, rewardConfigSnapshot: { directEligible: true } };
const order = { _id: event.orderId, economicDomain: "V3", businessBaseline: baseline, status: "RECEIVED", buyerMemberId: buyer,
  buyerUserId: "probe_b", goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0, paymentReview: { status: "CONFIRMED" },
  paidAt: shippedAt, shippedAt, receivedAt, packageCode: "MASK", items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }] };
const allowed = new Set(["v3EconomicMembers", "v3InitialMemberIdentities", "v3LifetimePerformanceSources", "v3LifetimeContributions",
  "v3SimulatedDirectSources", "v3SimulatedDirectRewards", "v3SimulatedNationalSales"]);
function collection(base, name) {
  if (name === "v3EconomicEvents" || name === "orders") {
    const value = name === "orders" ? order : event;
    return { where(q) { return { limit() { return { async get() { return { data: q._id === value._id ? [value] : [] }; } }; } }; } };
  }
  if (!allowed.has(name)) throw Error("PROBE_COLLECTION_FORBIDDEN");
  const target = base.collection(physical), key = (id) => `${name}|${id}`;
  return {
    where(q) { if (!q || Object.keys(q).length !== 1 || typeof q._id !== "string") throw Error("PROBE_QUERY_FORBIDDEN");
      return { limit(n) { return { async get() { const result = await target.where({ _id: key(q._id) }).limit(n).get();
        return { data: result.data.map((row) => ({ ...row, _id: q._id })) }; } }; } }; },
    doc(id) { return target.doc(key(id)); },
    add({ data }) { return target.add({ data: { ...data, _id: key(data._id), probeCollection: name } }); }
  };
}
const db = { serverDate: () => real.serverDate(), collection: (name) => collection(real, name),
  runTransaction: (fn) => real.runTransaction((tx) => fn({ collection: (name) => collection(tx, name) })) };
async function find(name, id) { return (await collection(real, name).where({ _id: id }).limit(1).get()).data[0] || null; }
async function seed(name, data) { if (!await find(name, data._id)) await collection(real, name).add({ data }); }
exports.main = async (input = {}, context = {}) => {
  if (!isTestRuntime(process.env, context) || input.Type !== "Timer" || !process.env.PROBE_TOKEN || input.Message !== process.env.PROBE_TOKEN) return { success: false, code: "PROBE_DENIED" };
  try {
    for (const userId of ["probe_a", "probe_b"]) {
      const memberId = `V3_MEMBER:${userId}`;
      await seed("v3EconomicMembers", { _id: memberId, domain: "V3", userId, lifetimePerformanceFen: 0 });
      await seed("v3InitialMemberIdentities", { _id: `INITIAL_MEMBER:${userId}`, domain: "V3", userId, memberId,
        type: "INITIAL_MEMBER", level: "MEMBER", createdAt: shippedAt, effectiveAt: shippedAt });
    }
    const args = { db, eventId, runtimeContext: context };
    const operations = [recordV3LifetimePerformance, createSimulatedDirectReward, recordV3SimulatedNationalSale];
    const first = [], second = [];
    for (const fn of operations) { first.push(await fn(args)); second.push(await fn(args)); }
    const a = await find("v3EconomicMembers", parent), b = await find("v3EconomicMembers", buyer);
    const direct = await find("v3SimulatedDirectRewards", `V3_SIM_DIRECT:${eventId}`);
    const national = await find("v3SimulatedNationalSales", `V3_SIM_N:${eventId}`);
    const valid = a.lifetimePerformanceFen === 45000 && b.lifetimePerformanceFen === 0 && direct && direct.beneficiaryMemberId === parent
      && direct.amountFen === 9000 && direct.fundDomain === "TEST_SIMULATION" && direct.isTestData === true
      && national && national.amountFen === 45000 && national.fundDomain === "TEST_SIMULATION" && national.isTestData === true
      && second.every((result) => result.reason === "ALREADY_PROCESSED");
    return { success: !!valid, parentLifetimeFen: a.lifetimePerformanceFen, buyerLifetimeFen: b.lifetimePerformanceFen,
      directFen: direct && direct.amountFen, nationalFen: national && national.amountFen,
      firstCreated: first.map((x) => x.created), repeated: second.map((x) => x.reason) };
  } catch (error) { return { success: false, code: String(error.code || "PROBE_FAILED") }; }
};
