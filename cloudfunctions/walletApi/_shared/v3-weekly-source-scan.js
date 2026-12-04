// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { cutoff } = require("./v3-receipt-week-fence");
const { previewSimulatedWeeklyRewards } = require("./v3-weekly-preview");
const { resolveV3GradesAt } = require("./v3-grade-history");
const { eligiblePurchaseMarkets } = require("./v3-simulated-markets");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const { createHash } = require("crypto");
const { evidenceHash } = require("./v3-weekly-evidence");

const PAGE_SIZE = 100;
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }
async function eventPage(db, { start, end, includeStart = false, includeEnd = true }, after = "", size = PAGE_SIZE) {
  if (!date(start) || !date(end) || start >= end || !Number.isSafeInteger(size) || size < 1 || size > PAGE_SIZE) fail("V3_WEEK_SCAN_INVALID");
  const lower = includeStart ? db.command.gte(start) : db.command.gt(start);
  const upper = includeEnd ? db.command.lte(end) : db.command.lt(end);
  const filter = { domain: "V3", receivedAt: lower.and(upper) };
  if (after) filter._id = db.command.gt(after);
  const { data } = await db.collection("v3EconomicEvents").where(filter).orderBy("_id", "asc").limit(size).get();
  if (!Array.isArray(data)) fail("V3_WEEK_SCAN_INVALID");
  for (const row of data) {
    if (typeof row?._id !== "string" || row._id <= after || !date(row.receivedAt)) fail("V3_WEEK_SCAN_INVALID");
    after = row._id;
  }
  return data;
}

async function scanEvents(db, window) {
  const rows = [];
  let after = "";
  for (;;) {
    const data = await eventPage(db, window, after);
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
    after = data[data.length - 1]._id;
  }
}

// Internal, read-only preview. The deployment control must only be set after
// every receipt writer has been fenced and earlier instances have drained.
async function scanSimulatedWeek({ db, settlementDate, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const end = cutoff(settlementDate), start = new Date(end.getTime() - 7 * 86400000);
  if (!date(now) || now <= end) fail("V3_WEEK_NOT_DUE");
  const [control, fence] = await Promise.all([
    find(db, "v3WeeklySettlementControl", "V3_WEEK_CONTROL"), find(db, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`)
  ]);
  if (!control || control.domain !== "V3" || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
    || !date(control.fenceStartedAt) || control.fenceStartedAt > start) fail("V3_WEEK_CONTROL_NOT_READY");
  if (!fence || fence.domain !== "V3" || fence.week !== settlementDate || fence.status !== "CLOSED"
    || !Number.isSafeInteger(fence.revision) || fence.revision < 0 || fence.boundaryCount !== 0
    || !date(fence.closedAt) || fence.closedAt <= end) fail("V3_WEEK_RECEIPTS_NOT_FENCED");
  const events = await scanEvents(db, { start, end });
  if (events.length !== fence.revision) fail("V3_WEEK_RECEIPT_COUNT_MISMATCH");
  const tasks = [], directSources = [], directRewards = [], marketSources = [], teamRewards = [], eventEvidence = [];
  const evidenceByEvent = new Map();
  async function readEvent(event) {
    if (!Array.isArray(event.ancestorMemberIds)) fail("V3_WEEK_EVENT_INVALID");
    const directId = `V3_SIM_DIRECT:${event._id}`;
    const [order, directTask, marketTask, source, market] = await Promise.all([
      find(db, "orders", event.orderId),
      find(db, "v3EconomicTasks", `V3_TASK:DIRECT_SIMULATION:${event._id}`),
      find(db, "v3EconomicTasks", `V3_TASK:MARKET_SIMULATION:${event._id}`),
      find(db, "v3SimulatedDirectSources", directId),
      find(db, "v3SimulatedMarketSources", `V3_SIM_MARKETS:${event._id}`)
    ]);
    if (!order || order.economicDomain !== "V3" || order.status !== "RECEIVED" || order.businessBaseline !== event.baseline
      || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId
      || order.goodsAmountFen !== event.amountFen || order.payAmountFen !== event.amountFen || order.freightFen !== 0
      || !order.paymentReview || order.paymentReview.status !== "CONFIRMED" || !date(order.paidAt) || !date(order.shippedAt)
      || order.paidAt > order.shippedAt || !date(order.receivedAt) || order.receivedAt.getTime() !== event.receivedAt.getTime()
      || !isValidReceiptEvidence({ order, event })
      || (!isKnownPackageOrder(order, event) && !isConfiguredPackageOrder(order, event))
      || !order.rewardConfigSnapshot || !event.rewardConfigSnapshot || !order.performanceConfigSnapshot || !event.performanceConfigSnapshot
      || typeof event.rewardConfigSnapshot.directEligible !== "boolean" || typeof event.performanceConfigSnapshot.teamPerformanceEligible !== "boolean"
      || order.rewardConfigSnapshot.directEligible !== event.rewardConfigSnapshot.directEligible
      || order.performanceConfigSnapshot.teamPerformanceEligible !== event.performanceConfigSnapshot.teamPerformanceEligible
      || (isKnownPackageOrder(order, event) && (!event.rewardConfigSnapshot.directEligible || !event.performanceConfigSnapshot.teamPerformanceEligible))) fail("V3_WEEK_ORDER_INVALID");
    if (!directTask || !marketTask) fail("V3_WEEK_TASK_INCOMPLETE");
    if (!source) fail("V3_WEEK_DIRECT_INVALID");
    let directReward = null;
    if (event.rewardConfigSnapshot.directEligible && event.ancestorMemberIds.length) {
      const reward = await find(db, "v3SimulatedDirectRewards", directId);
      if (!reward) fail("V3_WEEK_DIRECT_INVALID");
      directReward = reward;
    }
    if (!market || !Array.isArray(market.recipients)) fail("V3_WEEK_MARKET_INVALID");
    const grades = event.performanceConfigSnapshot.teamPerformanceEligible
      ? await resolveV3GradesAt({ db, memberIds: [event.buyerMemberId, ...event.ancestorMemberIds], at: event.receivedAt, runtimeContext }) : [];
    const expected = eligiblePurchaseMarkets(grades);
    if (JSON.stringify(expected) !== JSON.stringify(market.recipients)) fail("V3_WEEK_MARKET_INVALID");
    const hash = evidenceHash(event, order, expected);
    const rewards = [];
    for (const recipient of expected) {
      const reward = await find(db, "v3SimulatedTeamRewards", `V3_SIM_TEAM:${event._id}:${recipient.memberId}`);
      if (!reward) fail("V3_WEEK_TEAM_INVALID");
      rewards.push(reward);
    }
    return { event, directTask, marketTask, source, directReward, market, rewards, hash };
  }
  // Bound cross-order concurrency and append in the original event order so
  // the snapshot digest is independent of network response order.
  for (let start = 0; start < events.length; start += 2) {
    const batch = await Promise.all(events.slice(start, start + 2).map(readEvent));
    for (const row of batch) {
      tasks.push(row.directTask, row.marketTask);
      directSources.push(row.source);
      if (row.directReward) directRewards.push(row.directReward);
      marketSources.push(row.market);
      teamRewards.push(...row.rewards);
      evidenceByEvent.set(row.event._id, row.hash);
      eventEvidence.push([row.event._id, row.hash]);
    }
  }
  const summary = previewSimulatedWeeklyRewards({ settlementDate, events, tasks, directSources, directRewards, marketSources, teamRewards });
  const [latest, latestControl] = await Promise.all([
    find(db, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`), find(db, "v3WeeklySettlementControl", "V3_WEEK_CONTROL")
  ]);
  if (!latestControl || latestControl.domain !== "V3" || latestControl.receiptWritersFenced !== true || latestControl.previousInstancesDrained !== true
    || !date(latestControl.fenceStartedAt) || latestControl.fenceStartedAt.getTime() !== control.fenceStartedAt.getTime()) fail("V3_WEEK_CONTROL_NOT_READY");
  if (!latest || latest.domain !== "V3" || latest.week !== settlementDate || latest.status !== "CLOSED" || latest.revision !== fence.revision || latest.boundaryCount !== 0
    || !date(latest.closedAt) || latest.closedAt.getTime() !== fence.closedAt.getTime()) fail("V3_WEEK_FENCE_CHANGED");
  const items = [...directRewards, ...teamRewards].map((reward) => ({ rewardId: reward._id, type: reward.type,
    eventId: reward.eventId, orderId: reward.orderId, beneficiaryMemberId: reward.beneficiaryMemberId,
    level: reward.type === "TEAM" ? reward.level : null, amountFen: reward.amountFen, ruleVersion: reward.ruleVersion,
    evidenceHash: evidenceByEvent.get(reward.eventId) }))
    .sort((a, b) => a.rewardId < b.rewardId ? -1 : a.rewardId > b.rewardId ? 1 : 0);
  const digestData = ["V3_WEEK_SIMULATION_SNAPSHOT_2", settlementDate, start.toISOString(), end.toISOString(),
    fence.revision, fence.closedAt.toISOString(), control.fenceStartedAt.toISOString(), eventEvidence,
    items.map((item) => [item.rewardId, item.type, item.eventId, item.orderId, item.beneficiaryMemberId, item.level, item.amountFen, item.ruleVersion, item.evidenceHash])];
  const snapshotDigest = createHash("sha256").update(JSON.stringify(digestData), "utf8").digest("hex");
  return Object.assign({}, summary, { snapshotDigest, items, fenceRevision: fence.revision,
    fenceClosedAt: fence.closedAt, fenceStartedAt: control.fenceStartedAt });
}
module.exports = { scanSimulatedWeek, scanEvents, PAGE_SIZE, eventPage };
