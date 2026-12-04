// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { previewReadyTeams } = require("./v3-weekly-team-ready-preview");
const { previewSimulatedWeeklyRewards } = require("./v3-weekly-preview");
const { evidenceHash } = require("./v3-weekly-evidence");
const { itemHash } = require("./v3-weekly-snapshot-stage");
const { cutoff } = require("./v3-receipt-week-fence");
const { runTransactionWithRetry } = require("./transaction-retry");
const { createHash } = require("crypto");
const { validateDirectSource } = require("./v3-weekly-direct-source");
const { isKnownPackageOrder } = require("./v3-known-package");
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, collection, id) { return (await db.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null; }

// TEST-only staged evidence: no simulated posting or wallet mutation. Each
// receipt has its own immutable snapshot so a different deferred receipt can
// later become ready without invalidating already staged receipts.
async function processReadyTeamEvent({ db, settlementDate, eventId, now = new Date(), runtimeContext = {} }, mode) {
  if (typeof eventId !== "string" || !eventId.startsWith("ORDER_RECEIVED:") || eventId.length <= "ORDER_RECEIVED:".length) fail("V3_TEAM_EVENT_INVALID");
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now.getTime() < cutoff(settlementDate).getTime() + 2 * 3600000) fail("V3_WEEK_NOT_SETTLEMENT_DAY");
  const snapshot = await previewReadyTeams({ db, settlementDate, now, runtimeContext });
  const ready = snapshot.readyEvents.find((row) => row.eventId === eventId);
  if (!ready) fail("V3_TEAM_EVENT_NOT_READY");
  const items = snapshot.items.filter((item) => item.eventId === eventId);
  if (items.length !== ready.itemCount) fail("V3_TEAM_EVENT_INVALID");
  const runId = `V3_SIM_TEAM_EVENT:${settlementDate}:${eventId}`;
  const hashes = items.map((item) => itemHash(item, ready.eventDigest));
  const execute = async (tx) => {
    const fence = await find(tx, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`);
    const control = await find(tx, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
    if (!fence || fence.domain !== "V3" || fence.week !== settlementDate || fence.status !== "CLOSED" || fence.boundaryCount !== 0
      || fence.revision !== snapshot.fenceRevision || !(fence.closedAt instanceof Date) || fence.closedAt.getTime() !== snapshot.fenceClosedAt.getTime()
      || !control || control.domain !== "V3" || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
      || !(control.fenceStartedAt instanceof Date) || control.fenceStartedAt.getTime() !== snapshot.fenceStartedAt.getTime()) fail("V3_WEEK_RECEIPTS_NOT_FENCED");
    const event = await find(tx, "v3EconomicEvents", eventId);
    if (!event) fail("V3_TEAM_EVENT_INVALID");
    const order = await find(tx, "orders", event.orderId);
    const marketTask = await find(tx, "v3EconomicTasks", `V3_TASK:MARKET_SIMULATION:${eventId}`);
    const directTask = await find(tx, "v3EconomicTasks", `V3_TASK:DIRECT_SIMULATION:${eventId}`);
    const market = await find(tx, "v3SimulatedMarketSources", `V3_SIM_MARKETS:${eventId}`);
    const directId = `V3_SIM_DIRECT:${eventId}`;
    const directSource = await find(tx, "v3SimulatedDirectSources", directId);
    const directReward = await find(tx, "v3SimulatedDirectRewards", directId);
    if (!order || !market || !Array.isArray(market.recipients)) fail("V3_TEAM_EVENT_CHANGED");
    validateDirectSource({ settlementDate, event, order, task: directTask, source: directSource, reward: directReward });
    if (!event.performanceConfigSnapshot || !order.performanceConfigSnapshot
      || typeof event.performanceConfigSnapshot.teamPerformanceEligible !== "boolean"
      || event.performanceConfigSnapshot.teamPerformanceEligible !== order.performanceConfigSnapshot.teamPerformanceEligible
      || (isKnownPackageOrder(order, event) && !event.performanceConfigSnapshot.teamPerformanceEligible)) fail("V3_WEEK_ORDER_INVALID");
    const rewards = [];
    for (const item of items) {
      const reward = await find(tx, "v3SimulatedTeamRewards", item.rewardId);
      if (!reward) fail("V3_TEAM_EVENT_CHANGED");
      rewards.push(reward);
    }
    previewSimulatedWeeklyRewards({ settlementDate, events: [event], tasks: [directTask, marketTask], directSources: [directSource],
      directRewards: directReward ? [directReward] : [], marketSources: [market], teamRewards: rewards });
    const currentItems = rewards.map((reward) => ({ rewardId: reward._id, type: "TEAM", eventId, orderId: event.orderId,
      beneficiaryMemberId: reward.beneficiaryMemberId, level: reward.level, amountFen: reward.amountFen,
      ruleVersion: reward.ruleVersion, evidenceHash: evidenceHash(event, order, market.recipients) }));
    const currentDigest = createHash("sha256").update(JSON.stringify(["V3_READY_TEAM_EVENT_1", settlementDate,
      snapshot.fenceRevision, snapshot.fenceClosedAt.toISOString(), snapshot.fenceStartedAt.toISOString(),
      eventId, evidenceHash(event, order, market.recipients), currentItems]), "utf8").digest("hex");
    if (JSON.stringify(currentItems) !== JSON.stringify(items) || currentDigest !== ready.eventDigest) fail("V3_TEAM_EVENT_CHANGED");
    const existing = await find(tx, "v3SimulatedTeamEventRuns", runId);
    if (existing) {
      if (existing.domain !== "V3" || existing.fundDomain !== "TEST_SIMULATION" || existing.isTestData !== true
        || existing.settlementDate !== settlementDate || existing.eventId !== eventId
        || !["PREPARING", "VERIFIED", "SIMULATION_COMPLETE"].includes(existing.status)
        || existing.snapshotVerified !== (existing.status !== "PREPARING") || existing.eventDigest !== ready.eventDigest
        || existing.itemCount !== items.length || JSON.stringify(existing.itemHashes) !== JSON.stringify(hashes)) fail("V3_TEAM_EVENT_STAGE_CONFLICT");
      for (let i = 0; i < items.length; i++) {
        const item = await find(tx, "v3SimulatedTeamEventItems", `${runId}:${i}`);
        if (!item || item.domain !== "V3" || item.fundDomain !== "TEST_SIMULATION" || item.isTestData !== true
          || item.status !== "PREPARING" || item.runId !== runId || item.index !== i
          || item.itemHash !== hashes[i] || itemHash(item, ready.eventDigest) !== hashes[i]) fail("V3_TEAM_EVENT_STAGE_CONFLICT");
      }
      if (existing.status === "SIMULATION_COMPLETE") {
        if (existing.nextIndex !== items.length) fail("V3_TEAM_EVENT_STAGE_CONFLICT");
        for (let i = 0; i < items.length; i++) {
          const posted = await find(tx, "v3SimulatedWeeklyPosted", `V3_SIM_WEEK_POSTED:${items[i].rewardId}`);
          if (!posted || posted.domain !== "V3" || posted.fundDomain !== "TEST_SIMULATION" || posted.isTestData !== true
            || posted.status !== "SIMULATED_POSTED" || posted.runId !== runId || posted.itemId !== `${runId}:${i}`
            || posted.itemHash !== hashes[i] || posted.rewardId !== items[i].rewardId || posted.eventId !== eventId
            || posted.type !== "TEAM" || posted.beneficiaryMemberId !== items[i].beneficiaryMemberId
            || posted.amountFen !== items[i].amountFen || posted.settlementDate !== settlementDate) fail("V3_TEAM_EVENT_POST_CONFLICT");
        }
        return { posted: false, reason: "ALREADY_COMPLETE", runId };
      }
      if (existing.status === "VERIFIED") {
        if (!Number.isSafeInteger(existing.nextIndex) || existing.nextIndex < 0 || existing.nextIndex > existing.itemCount) fail("V3_TEAM_EVENT_STAGE_CONFLICT");
        if (mode === "post") {
          if (existing.nextIndex !== 0) fail("V3_TEAM_EVENT_STAGE_CONFLICT");
          if (fence.teamMainStarted === true) fail("V3_TEAM_LEGACY_BATCH_EXISTS");
          if ((fence.teamMainStarted !== undefined && fence.teamMainStarted !== false)
            || (fence.teamIndependentPosted !== undefined && fence.teamIndependentPosted !== true)) fail("V3_TEAM_EVENT_STAGE_CONFLICT");
          if (await find(tx, "v3SimulatedWeeklyRuns", `V3_SIM_WEEK:${settlementDate}`)) fail("V3_TEAM_LEGACY_BATCH_EXISTS");
          if (!fence.teamIndependentPosted) await tx.collection("v3ReceiptWeeks").doc(`V3_RECEIPT_WEEK:${settlementDate}`)
            .update({ data: { teamIndependentPosted: true } });
          for (let i = 0; i < items.length; i++) {
            const id = `V3_SIM_WEEK_POSTED:${items[i].rewardId}`;
            if (await find(tx, "v3SimulatedWeeklyPosted", id)) fail("V3_TEAM_EVENT_POST_CONFLICT");
            await tx.collection("v3SimulatedWeeklyPosted").add({ data: { _id: id, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
              status: "SIMULATED_POSTED", settlementDate, runId, itemId: `${runId}:${i}`, itemHash: hashes[i],
              rewardId: items[i].rewardId, type: "TEAM", eventId, beneficiaryMemberId: items[i].beneficiaryMemberId,
              amountFen: items[i].amountFen, createdAt: db.serverDate() } });
          }
          await tx.collection("v3SimulatedTeamEventRuns").doc(runId).update({ data: { status: "SIMULATION_COMPLETE",
            nextIndex: items.length, peerNextIndex: 0, completedAt: db.serverDate() } });
          return { posted: true, runId, itemCount: items.length };
        }
        return { staged: false, verified: false, reason: "ALREADY_VERIFIED", runId };
      }
      if (mode === "post") fail("V3_TEAM_EVENT_NOT_VERIFIED");
      if (mode === "verify") {
        await tx.collection("v3SimulatedTeamEventRuns").doc(runId).update({ data: { status: "VERIFIED", snapshotVerified: true,
          nextIndex: 0, verifiedAt: db.serverDate() } });
        return { verified: true, runId, itemCount: items.length };
      }
      return { staged: false, reason: "ALREADY_STAGED", runId };
    }
    if (mode !== "stage") fail("V3_TEAM_EVENT_NOT_STAGED");
    await tx.collection("v3SimulatedTeamEventRuns").add({ data: { _id: runId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
      settlementDate, eventId, eventDigest: ready.eventDigest, status: "PREPARING", snapshotVerified: false,
      itemCount: items.length, itemHashes: hashes, createdAt: db.serverDate() } });
    for (let i = 0; i < items.length; i++) await tx.collection("v3SimulatedTeamEventItems").add({ data: { ...items[i],
      _id: `${runId}:${i}`, runId, index: i, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
      status: "PREPARING", itemHash: hashes[i], createdAt: db.serverDate() } });
    return { staged: true, runId, itemCount: items.length };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-team-event-stage" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-team-event-stage-recheck" });
  }
  return result && result.result !== undefined ? result.result : result;
}
const stageReadyTeamEvent = (args) => processReadyTeamEvent(args, "stage");
const verifyReadyTeamEvent = (args) => processReadyTeamEvent(args, "verify");
const postReadyTeamEvent = (args) => processReadyTeamEvent(args, "post");
module.exports = { stageReadyTeamEvent, verifyReadyTeamEvent, postReadyTeamEvent };
