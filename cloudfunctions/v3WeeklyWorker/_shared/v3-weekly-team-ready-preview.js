// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { scanDirectSources } = require("./v3-weekly-direct-source");
const { scanEvents } = require("./v3-weekly-source-scan");
const { cutoff } = require("./v3-receipt-week-fence");
const { resolveV3GradesAt } = require("./v3-grade-history");
const { eligiblePurchaseMarkets } = require("./v3-simulated-markets");
const { previewSimulatedWeeklyRewards } = require("./v3-weekly-preview");
const { evidenceHash } = require("./v3-weekly-evidence");
const { createHash } = require("crypto");
const { isKnownPackageOrder } = require("./v3-known-package");

function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, collection, id) {
  return (await db.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null;
}

// Read-only evidence for ready TEAM sources. Deferred events are never zeroed
// out or authorized for settlement; a full stable fence is still required.
async function previewReadyTeams({ db, settlementDate, now = new Date(), runtimeContext = {} }) {
  const directBefore = await scanDirectSources({ db, settlementDate, now, runtimeContext });
  const end = cutoff(settlementDate), start = new Date(end.getTime() - 7 * 86400000);
  const events = await scanEvents(db, { start, end });
  if (events.length !== directBefore.eventCount) fail("V3_WEEK_TEAM_PREVIEW_CHANGED");
  const items = [], readyEvents = [], deferredEventIds = [];
  for (const event of events) {
    const taskId = `V3_TASK:MARKET_SIMULATION:${event._id}`;
    const [marketTask, market] = await Promise.all([
      find(db, "v3EconomicTasks", taskId), find(db, "v3SimulatedMarketSources", `V3_SIM_MARKETS:${event._id}`)
    ]);
    if (!marketTask || marketTask.domain !== "V3" || marketTask.eventId !== event._id || marketTask.kind !== "MARKET_SIMULATION") fail("V3_WEEK_TASK_INCOMPLETE");
    if (marketTask.status !== "DONE") {
      if (marketTask.status !== "PENDING" || marketTask.lastErrorCode !== "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED" || market) fail("V3_WEEK_TASK_INCOMPLETE");
      if (!event.performanceConfigSnapshot || event.performanceConfigSnapshot.teamPerformanceEligible !== true) fail("V3_WEEK_TASK_INCOMPLETE");
      const grades = await resolveV3GradesAt({ db, memberIds: [event.buyerMemberId, ...event.ancestorMemberIds], at: event.receivedAt, runtimeContext });
      let unresolved = false;
      try { eligiblePurchaseMarkets(grades); }
      catch (error) { if (error && error.code === "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED") unresolved = true; else throw error; }
      if (!unresolved) fail("V3_WEEK_TASK_INCOMPLETE");
      deferredEventIds.push(event._id);
      continue;
    }
    if (!market || !Array.isArray(market.recipients) || !event.performanceConfigSnapshot
      || typeof event.performanceConfigSnapshot.teamPerformanceEligible !== "boolean") fail("V3_WEEK_MARKET_INVALID");
    const grades = event.performanceConfigSnapshot.teamPerformanceEligible
      ? await resolveV3GradesAt({ db, memberIds: [event.buyerMemberId, ...event.ancestorMemberIds], at: event.receivedAt, runtimeContext }) : [];
    const recipients = eligiblePurchaseMarkets(grades);
    if (JSON.stringify(recipients) !== JSON.stringify(market.recipients)) fail("V3_WEEK_MARKET_INVALID");
    const directId = `V3_SIM_DIRECT:${event._id}`;
    const [order, directTask, directSource, directReward] = await Promise.all([
      find(db, "orders", event.orderId), find(db, "v3EconomicTasks", `V3_TASK:DIRECT_SIMULATION:${event._id}`),
      find(db, "v3SimulatedDirectSources", directId), find(db, "v3SimulatedDirectRewards", directId)
    ]);
    if (!order || !order.performanceConfigSnapshot
      || order.performanceConfigSnapshot.teamPerformanceEligible !== event.performanceConfigSnapshot.teamPerformanceEligible
      || (isKnownPackageOrder(order, event) && !event.performanceConfigSnapshot.teamPerformanceEligible)) fail("V3_WEEK_ORDER_INVALID");
    const rewards = [];
    for (const recipient of recipients) {
      const reward = await find(db, "v3SimulatedTeamRewards", `V3_SIM_TEAM:${event._id}:${recipient.memberId}`);
      if (!reward) fail("V3_WEEK_TEAM_INVALID");
      rewards.push(reward);
    }
    previewSimulatedWeeklyRewards({ settlementDate, events: [event], tasks: [directTask, marketTask],
      directSources: [directSource], directRewards: directReward ? [directReward] : [], marketSources: [market], teamRewards: rewards });
    const hash = evidenceHash(event, order, recipients);
    const eventItems = rewards.map((reward) => ({ rewardId: reward._id, type: "TEAM", eventId: event._id, orderId: event.orderId,
      beneficiaryMemberId: reward.beneficiaryMemberId, level: reward.level, amountFen: reward.amountFen,
      ruleVersion: reward.ruleVersion, evidenceHash: hash }));
    const eventDigest = createHash("sha256").update(JSON.stringify(["V3_READY_TEAM_EVENT_1", settlementDate,
      directBefore.fenceRevision, directBefore.fenceClosedAt.toISOString(), directBefore.fenceStartedAt.toISOString(),
      event._id, hash, eventItems]), "utf8").digest("hex");
    readyEvents.push({ eventId: event._id, eventDigest, itemCount: eventItems.length });
    items.push(...eventItems);
  }
  const directAfter = await scanDirectSources({ db, settlementDate, now, runtimeContext });
  if (directBefore.snapshotDigest !== directAfter.snapshotDigest || directBefore.eventCount !== directAfter.eventCount) fail("V3_WEEK_TEAM_PREVIEW_CHANGED");
  const totalFen = items.reduce((sum, item) => sum + item.amountFen, 0);
  if (!Number.isSafeInteger(totalFen)) fail("V3_WEEK_AMOUNT_INVALID");
  const snapshotDigest = createHash("sha256").update(JSON.stringify(["V3_READY_TEAM_WEEK_1", settlementDate,
    directBefore.snapshotDigest, readyEvents, deferredEventIds]), "utf8").digest("hex");
  return { settlementDate, eventCount: events.length, directSnapshotDigest: directBefore.snapshotDigest,
    fenceRevision: directBefore.fenceRevision, fenceClosedAt: directBefore.fenceClosedAt, fenceStartedAt: directBefore.fenceStartedAt,
    readyEvents, deferredEventIds, snapshotDigest, items, totalFen,
    fundDomain: "TEST_SIMULATION", isTestData: true, status: "READY_TEAM_PREVIEW_ONLY" };
}
module.exports = { previewReadyTeams };
