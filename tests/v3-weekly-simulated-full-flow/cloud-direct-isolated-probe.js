// TEST-only diagnostic. Build replaces the identity placeholder; all writes
// are confined to a unique prefix in an ADMINONLY synthetic collection.
const cloud = require("wx-server-sdk");
const { runDirectWeek } = require("./_shared/v3-weekly-direct-coordinator");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const real = cloud.database();
const prefix = "direct_lane_probe_20261117_9f1d|";
const mutable = new Set(["v3SimulatedDirectWeeklyRuns", "v3SimulatedDirectWeeklyItems", "v3SimulatedWeeklyPosted"]);
const readable = new Set(["v3WeeklySettlementControl", "v3ReceiptWeeks", "v3EconomicEvents", "orders", "v3EconomicTasks",
  "v3SimulatedDirectSources", "v3SimulatedDirectRewards", "v3SimulatedMarketSources", "v3SimulatedTeamRewards",
  "v3MonthlyPromotionControl", "v3EconomicMembers", "v3InitialMemberIdentities", "v3GradeEvents",
  "v3MonthlyPromotionRuns", "v3MonthlyPromotionItems", "v3ManualGradeGrants", ...mutable]);
const virtualFence = { _id: "V3_RECEIPT_WEEK:2026-11-11", domain: "V3", week: "2026-11-11", status: "CLOSED",
  revision: 1, boundaryCount: 0, closedAt: new Date("2026-11-10T14:00:01Z") };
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
      if (name === "v3ReceiptWeeks") return { data: [virtualFence] };
      if (mutable.has(name) && !filter._id) throw Error("PROBE_KEY_REQUIRED");
      let q = base.collection(target).where(filter);
      if (sort) q = q.orderBy("_id", sort);
      const result = await q.limit(count).get();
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
    const result = await runDirectWeek({ db, settlementDate: "2026-11-11", now: new Date("2026-11-11T01:00:00Z"), runtimeContext: context, maxItems: 1 });
    return { success: true, completed: result.completed === true, reason: result.reason || "", processed: result.processed || 0 };
  } catch (error) { return { success: false, code: String(error.code || "PROBE_FAILED") }; }
};
