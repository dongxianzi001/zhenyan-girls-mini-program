// TEST-only diagnostic. The second order, PEER relation and selected grades
// are fixtures; writes are isolated by prefix in an ADMINONLY collection.
const cloud = require("wx-server-sdk");
const { processReadyTeamBatch } = require("./_shared/v3-weekly-team-ready-coordinator");
const { runSimulatedWeek } = require("./_shared/v3-weekly-simulated-coordinator");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const real = cloud.database();
const prefix = "team_mixed_probe_20261117_1d6a|";
const mutable = new Set(["v3ReceiptWeeks", "v3SimulatedTeamEventRuns", "v3SimulatedTeamEventItems", "v3SimulatedWeeklyPosted", "v3SimulatedWeeklyRuns", "v3SimulatedWeeklyItems", "v3SimulatedPeerRewards"]);
const readable = new Set(["v3WeeklySettlementControl", "v3ReceiptWeeks", "v3EconomicEvents", "orders", "v3EconomicTasks",
  "v3SimulatedDirectSources", "v3SimulatedDirectRewards", "v3SimulatedMarketSources", "v3SimulatedTeamRewards",
  "v3MonthlyPromotionControl", "v3EconomicMembers", "v3InitialMemberIdentities", "v3GradeEvents",
  "v3MonthlyPromotionRuns", "v3MonthlyPromotionItems", "v3ManualGradeGrants", "v3ReferralRelations", ...mutable]);
const virtualFence = { _id: "V3_RECEIPT_WEEK:2026-11-11", domain: "V3", week: "2026-11-11", status: "CLOSED",
  revision: 2, boundaryCount: 0, closedAt: new Date("2026-11-10T14:00:01Z") };
const virtualControl = { _id: "V3_WEEK_CONTROL", domain: "V3", receiptWritersFenced: true,
  previousInstancesDrained: true, fenceStartedAt: new Date("2026-11-03T14:00:00Z") };

function collection(base, name) {
  if (!readable.has(name)) throw Error("PROBE_COLLECTION_DENIED");
  const target = mutable.has(name) ? "v3DbFlowTest_c00e3f59fdd1"
    : name === "v3GradeEvents" ? "v3TeamGradeProbeP9"
      : name === "v3SimulatedDirectRewards" ? "v3TeamDirectProbeP9" : "v3TeamFlowProbeP9";
  let filter = {}, sort = null, count = 1;
  const key = (id) => prefix + name + "|" + id;
  return {
    where(value) {
      filter = Object.assign({}, value);
      if (name === "v3EconomicEvents") filter.type = "ORDER_RECEIVED";
      if (filter._id && typeof filter._id !== "string") throw Error("PROBE_PAGINATION_DENIED");
      if (mutable.has(name) && filter._id) filter._id = key(filter._id);
      return this;
    },
    orderBy(field, direction) { if (field !== "_id") throw Error("PROBE_ORDER_DENIED"); sort = direction; return this; },
    limit(value) { count = value; return this; },
    async get() {
      if (name === "v3WeeklySettlementControl") return { data: [virtualControl] };
      const extraEvent = "ORDER_RECEIVED:probeOrderP9z", extraDirect = `V3_SIM_DIRECT:${extraEvent}`;
      if (name === "v3EconomicTasks" && filter._id === `V3_TASK:MARKET_SIMULATION:${extraEvent}`) return { data: [{
        _id: filter._id, domain: "V3", eventId: extraEvent, kind: "MARKET_SIMULATION", status: "PENDING",
        lastErrorCode: "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED" }] };
      if (name === "v3SimulatedMarketSources" && filter._id === `V3_SIM_MARKETS:${extraEvent}`) return { data: [] };
      if (name === "v3ReferralRelations" && filter._id === "V3_RELATION:V3_MEMBER:probeParentP9") return { data: [{
        _id: filter._id, domain: "V3", memberId: "V3_MEMBER:probeParentP9", referrerMemberId: "V3_MEMBER:probePeerParent",
        boundAt: new Date("2026-11-01T00:00:00Z") }] };
      if (mutable.has(name) && !filter._id) throw Error("PROBE_KEY_REQUIRED");
      const originalFilter = { ...filter };
      if (name === "orders" && filter._id === "probeOrderP9z") filter._id = "probeOrderP9";
      if (name === "v3EconomicTasks" && filter._id === `V3_TASK:DIRECT_SIMULATION:${extraEvent}`) filter._id = "V3_TASK:DIRECT_SIMULATION:ORDER_RECEIVED:probeOrderP9";
      if (["v3SimulatedDirectSources", "v3SimulatedDirectRewards"].includes(name) && filter._id === extraDirect) filter._id = "V3_SIM_DIRECT:ORDER_RECEIVED:probeOrderP9";
      let q = base.collection(target).where(filter);
      if (sort) q = q.orderBy("_id", sort);
      const result = await q.limit(count).get();
      if (name === "v3EconomicEvents" && !originalFilter._id && result.data.length === 1) {
        const original = result.data[0];
        result.data.push({ ...original, _id: extraEvent, orderId: "probeOrderP9z", buyerMemberId: "V3_MEMBER:probeBuyerP9z",
          buyerUserId: "probeBuyerP9z", ancestorMemberIds: ["V3_MEMBER:probeIntermediate", "V3_MEMBER:probeParentP9"] });
      }
      if (name === "orders" && originalFilter._id === "probeOrderP9z") result.data = result.data.map((row) => ({ ...row,
        _id: "probeOrderP9z", buyerMemberId: "V3_MEMBER:probeBuyerP9z", buyerUserId: "probeBuyerP9z" }));
      if (name === "v3EconomicTasks" && originalFilter._id === `V3_TASK:DIRECT_SIMULATION:${extraEvent}`) result.data = result.data.map((row) => ({ ...row, _id: originalFilter._id, eventId: extraEvent }));
      if (["v3SimulatedDirectSources", "v3SimulatedDirectRewards"].includes(name) && originalFilter._id === extraDirect) result.data = result.data.map((row) => ({ ...row,
        _id: extraDirect, eventId: extraEvent, orderId: "probeOrderP9z", beneficiaryMemberId: "V3_MEMBER:probeIntermediate" }));
      if (name === "v3EconomicMembers" && filter._id === "V3_MEMBER:probeParentP9") {
        return { data: result.data.map((row) => ({ ...row, referrerMemberId: "V3_MEMBER:probePeerParent" })) };
      }
      if (!mutable.has(name)) return result;
      return { data: result.data.map((row) => ({ ...row, _id: row._id.slice((prefix + name + "|").length) })) };
    },
    doc(id) { if (!mutable.has(name)) throw Error("PROBE_WRITE_DENIED"); return base.collection(target).doc(key(id)); },
    add({ data }) {
      if (!mutable.has(name) || typeof data._id !== "string") throw Error("PROBE_WRITE_DENIED");
      return base.collection(target).add({ data: { ...data, _id: key(data._id) } });
    }
  };
}
const db = { command: real.command, serverDate: () => real.serverDate(), collection: (name) => collection(real, name),
  runTransaction: (fn) => real.runTransaction((tx) => fn({ collection: (name) => collection(tx, name) })) };
exports.main = async (event, context = {}) => {
  const envs = [process.env.TCB_ENV, process.env.SCF_NAMESPACE, context.namespace].filter(Boolean);
  if (!envs.length || envs.some((env) => env !== "zhenyan-test-d2grtc0azb3718b06")) return { success: false, code: "TEST_ONLY" };
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { success: false, code: "DENIED" };
  const users = await real.collection("users").where({ openid }).limit(2).get();
  if (users.data.length !== 1 || users.data[0]._id !== "__AUTHORIZED_USER_ID__") return { success: false, code: "DENIED" };
  try {
    await real.runTransaction(async (tx) => {
      const id = `${prefix}v3ReceiptWeeks|${virtualFence._id}`;
      const rows = await tx.collection("v3DbFlowTest_c00e3f59fdd1").where({ _id: id }).limit(1).get();
      if (!rows.data.length) await tx.collection("v3DbFlowTest_c00e3f59fdd1").add({ data: { ...virtualFence, _id: id } });
    });
    if (event && event.action === "init") return { success: true, initialized: true };
    if (event && event.action === "main") {
      const result = await runSimulatedWeek({ db, settlementDate: "2026-11-11", now: new Date("2026-11-11T01:00:00Z"), runtimeContext: context, maxItems: 10 });
      return { success: true, completed: result.completed === true, reason: result.reason || "" };
    }
    if (event && event.action !== "ready") return { success: false, code: "INVALID_ACTION" };
    const result = await processReadyTeamBatch({ db, settlementDate: "2026-11-11", now: new Date("2026-11-11T01:00:00Z"), runtimeContext: context, maxEvents: 1 });
    return { success: true, processed: result.processed, deferredEventCount: result.deferredEventCount, peerErrors: result.peerErrors.length };
  } catch (error) { return { success: false, code: String(error.code || "PROBE_FAILED") }; }
};
