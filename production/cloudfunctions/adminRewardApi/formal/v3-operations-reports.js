const { monthStart } = require("./_shared/v3-manual-grant");

const formalScope = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const testScope = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true };
const memberPrefix = "V3_MEMBER:";
const eventPrefix = "ORDER_RECEIVED:";
const pageSize = 20;

function invalid(message) {
  throw Object.assign(new Error(message), { code: "INVALID_REQUEST", isBusinessError: true });
}

function id(value) {
  if (value == null || value === "") return "";
  if (typeof value !== "string" || !/^[\w:-]{1,160}$/.test(value)) invalid("查询编号无效");
  return value;
}

function fromPrefix(value, prefix) {
  return typeof value === "string" && value.startsWith(prefix) ? value.slice(prefix.length) : "";
}

function readPage(db, collection, scope, page, timeField) {
  const query = db.collection(collection).where(scope);
  return Promise.all([query.count(), query.orderBy(timeField, "desc").orderBy("_id", "desc")
    .skip((page - 1) * pageSize).limit(pageSize).get()]);
}

async function listV3RewardSources(db, input, formal) {
  const { type, page } = input;
  if (!["DIRECT", "TEAM", "PEER"].includes(type)) invalid("请选择有效的奖励类型");
  const userId = id(input.userId);
  const orderId = id(input.orderId);
  const fund = formal ? formalScope : testScope;
  const scope = { ...fund, type, status: formal ? type === "PEER" ? "ACCRUED" : "SETTLED" : "SIMULATED_POSTED" };
  if (userId) scope.beneficiaryMemberId = memberPrefix + userId;
  const collection = formal ? type === "PEER" ? "v3FormalPeerAccruals" : "v3FormalSettlementCredits"
    : type === "PEER" ? "v3SimulatedPeerRewards" : "v3SimulatedWeeklyPosted";
  const sourceField = formal ? "sourceId" : "eventId";
  const teams = formal ? "v3FormalSettlementCredits" : "v3SimulatedWeeklyPosted";
  const teamScope = { ...fund, type: "TEAM", status: formal ? "SETTLED" : "SIMULATED_POSTED" };
  if (orderId && type === "PEER") {
    const linked = await db.collection(teams).where({ ...teamScope, [sourceField]: eventPrefix + orderId }).limit(4).get();
    if (linked.data.length > 3) invalid("此订单的 TEAM 来源异常，请核对");
    if (!linked.data.length) return { formal, total: 0, list: [], pageSize };
    scope.sourceTeamId = db.command.in(linked.data.map((row) => row._id));
  } else if (orderId) {
    scope[sourceField] = eventPrefix + orderId;
  }
  const [count, result] = await readPage(db, collection, scope, page, formal && type !== "PEER" ? "settledAt" : "createdAt");
  let teamById = new Map();
  if (type === "PEER" && result.data.length) {
    const teamIds = [...new Set(result.data.map((row) => row.sourceTeamId).filter((value) => typeof value === "string" && value))];
    if (teamIds.length) {
      const linked = await db.collection(teams).where({ ...teamScope, _id: db.command.in(teamIds) }).limit(pageSize).get();
      teamById = new Map(linked.data.map((row) => [row._id, row]));
    }
  }
  return { formal, total: count.total, pageSize, list: result.data.map((row) => {
    const source = type === "PEER" ? teamById.get(row.sourceTeamId) : row;
    return {
      _id: row._id, type, status: formal && type === "PEER" && row.monthlyRunId && row.walletPostedAt ? "SETTLED" : row.status,
      amountFen: Number.isSafeInteger(row.amountFen) && row.amountFen >= 0 ? row.amountFen : null,
      userId: fromPrefix(row.beneficiaryMemberId, memberPrefix),
      orderId: fromPrefix(source?.[sourceField], eventPrefix),
      sourceTeamId: row.sourceTeamId || null,
      period: row.month || row.settlementDate || fromPrefix(row.runId, "V3_FORMAL_DIRECT_WEEK:"),
      createdAt: row.settledAt || row.createdAt
    };
  }) };
}

async function getV3PromotionResults(db, input, formal) {
  let effectiveAt;
  try { effectiveAt = monthStart(input.month); }
  catch { invalid("请选择有效的晋级月份"); }
  const fund = formal ? formalScope : { domain: "V3", fundDomain: db.command.nin(["FORMAL"]), isTestData: db.command.nin([false]) };
  const result = await db.collection("v3MonthlyPromotionRuns").where({ ...fund, _id: `V3_PROMOTION_RUN:${input.month}`,
    effectiveMonth: input.month, effectiveAt }).limit(1).get();
  const run = result.data[0];
  if (!run) return { formal, run: null, list: [], total: 0, pageSize };
  const summary = {
    status: run.status, effectiveAt, completedAt: run.completedAt || null,
    automaticCount: run.planCount, manualCount: Array.isArray(run.manualGrantIds) ? run.manualGrantIds.length : 0
  };
  if (run.status !== "COMPLETE") return { formal, run: summary, list: [], total: 0, pageSize };
  const [count, events] = await readPage(db, "v3GradeEvents", { ...fund, effectiveAt, source: db.command.in(["AUTO", "MANUAL"]) },
    input.page, "createdAt");
  return { formal, run: summary, total: count.total, pageSize, list: events.data.map((row) => ({
    _id: row._id, userId: fromPrefix(row.memberId, memberPrefix), source: row.source, outcome: row.outcome,
    fromLevel: row.fromLevel, toLevel: row.toLevel, effectiveAt: row.effectiveAt
  })) };
}

module.exports = { listV3RewardSources, getV3PromotionResults };
