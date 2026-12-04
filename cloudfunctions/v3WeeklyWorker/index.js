const { isTestRuntime } = require("./_shared/test-runtime");
const { authenticateTimer } = require("./_shared/v3-timer-auth");
const { weeklySettlementDate } = require("./_shared/v3-weekly-period");
const { cutoff } = require("./_shared/v3-receipt-week-fence");
const { runSimulatedWeek } = require("./_shared/v3-weekly-simulated-coordinator");
const { runDirectWeek } = require("./_shared/v3-weekly-direct-coordinator");
const { scanEvents } = require("./_shared/v3-weekly-source-scan");
const { processSimulatedPeerBatch } = require("./_shared/v3-simulated-peer-batch");
const { processReadyTeamBatch } = require("./_shared/v3-weekly-team-ready-coordinator");
const { isFormalDirectWeekRuntime, runFormalDirectWeek } = require("./_shared/v3-formal-direct-coordinator");
const { isFormalTeamWeekRuntime, runFormalTeamBatch, reconcileFormalTeamWeek } = require("./_shared/v3-formal-team-post");
const { isFormalPeerRuntime, runFormalPeerBatch } = require("./_shared/v3-formal-peer-accrual");
const cloud = require("wx-server-sdk");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const WEEK_MS = 7 * 86400000;

function nextWeek(week) {
  return new Date(Date.parse(`${week}T00:00:00Z`) + WEEK_MS).toISOString().slice(0, 10);
}

async function hasOnlyDeferredMarketTasks(week) {
  const end = cutoff(week), start = new Date(end.getTime() - WEEK_MS);
  const fenceRows = await db.collection("v3ReceiptWeeks").where({ _id: `V3_RECEIPT_WEEK:${week}` }).limit(1).get();
  const fence = fenceRows.data[0], events = await scanEvents(db, { start, end });
  if (!fence || fence.domain !== "V3" || fence.week !== week || fence.status !== "CLOSED" || fence.boundaryCount !== 0
    || !Number.isSafeInteger(fence.revision) || fence.revision !== events.length) return false;
  let deferred = 0;
  for (const event of events) {
    const rows = await db.collection("v3EconomicTasks").where({ _id: `V3_TASK:MARKET_SIMULATION:${event._id}` }).limit(1).get();
    const task = rows.data[0];
    if (!task || task.domain !== "V3" || task.eventId !== event._id || task.kind !== "MARKET_SIMULATION") return false;
    if (task.status === "DONE") continue;
    if (task.status !== "PENDING" || task.lastErrorCode !== "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED") return false;
    deferred++;
  }
  return deferred > 0;
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = isFormalDirectWeekRuntime(process.env, context);
  if (!test && !formal) return { success: false, code: "TEST_ENVIRONMENT_REQUIRED" };
  const authError = authenticateTimer(event, process.env.V3_TIMER_TOKEN);
  if (authError) return { success: false, code: authError };
  try {
    if (formal) {
      const args = { db, runtimeContext: context };
      const stages = [["direct", runFormalDirectWeek]];
      if (isFormalTeamWeekRuntime(process.env, context)) stages.push(["team", runFormalTeamBatch], ["reconciliation", reconcileFormalTeamWeek]);
      if (isFormalPeerRuntime(process.env, context)) stages.push(["peer", runFormalPeerBatch]);
      const data = {}, errors = {};
      for (const [name, execute] of stages) {
        try { data[name] = await execute(args); }
        catch (error) { errors[name] = /^[A-Z0-9_]+$/.test(error?.code) ? error.code : "WEEK_WORKER_FAILED"; }
      }
      return { success: !Object.keys(errors).length, data: { ...data.direct, ...data, errors } };
    }
    const rows = await db.collection("v3WeeklySettlementControl").where({ _id: "V3_WEEK_CONTROL" }).limit(1).get();
    const control = rows.data[0];
    if (!control || control.domain !== "V3" || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
      || !(control.fenceStartedAt instanceof Date) || !Number.isFinite(control.fenceStartedAt.getTime())) {
      return { success: false, code: "V3_WEEK_CONTROL_NOT_READY" };
    }
    let week = weeklySettlementDate(new Date(control.fenceStartedAt.getTime() + 1));
    if (cutoff(week).getTime() - WEEK_MS < control.fenceStartedAt.getTime()) week = nextWeek(week);
    const now = new Date();
    let peer = null;
    const peerErrors = [];
    const deferredWeeks = [];
    for (let i = 0; i < 1000; i++) {
      if (now.getTime() < cutoff(week).getTime() + 2 * 3600000) {
        return { success: true, data: { processed: false, reason: "NOT_DUE", settlementDate: week, peer, peerErrors, deferredWeeks } };
      }
      const runs = await db.collection("v3SimulatedWeeklyRuns").where({ _id: `V3_SIM_WEEK:${week}` }).limit(1).get();
      const run = runs.data[0];
      if (!run || run.status !== "SIMULATION_COMPLETE") {
        if (!run) {
          const direct = await runDirectWeek({ db, settlementDate: week, now, runtimeContext: context, maxItems: 10 });
          if (!direct.completed && direct.reason !== "ALREADY_COMPLETE") {
            return { success: true, data: Object.assign({ settlementDate: week, lane: "DIRECT", peer, peerErrors }, direct) };
          }
        }
        try {
          const result = await runSimulatedWeek({ db, settlementDate: week, now, runtimeContext: context, maxItems: 10 });
          return { success: true, data: Object.assign({ settlementDate: week, peer, peerErrors, deferredWeeks }, result) };
        } catch (error) {
          if (run || !["V3_WEEK_MARKET_INVALID", "V3_WEEK_TASK_INCOMPLETE"].includes(error && error.code)
            || !(await hasOnlyDeferredMarketTasks(week))) throw error;
          const readyTeam = await processReadyTeamBatch({ db, settlementDate: week, now, runtimeContext: context, maxEvents: 5 });
          deferredWeeks.push({ settlementDate: week, code: error.code, deferredReason: "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED", readyTeam });
          week = nextWeek(week);
          continue;
        }
      }
      if (run.domain !== "V3" || run.fundDomain !== "TEST_SIMULATION" || run.isTestData !== true
        || run.settlementDate !== week || run.snapshotVerified !== true || !Number.isSafeInteger(run.itemCount)
        || run.itemCount < 0 || run.nextIndex !== run.itemCount) return { success: false, code: "V3_WEEK_RUN_INVALID" };
      if (!peer) {
        const rows = await db.collection("v3SimulatedPeerProgress").where({ _id: `V3_SIM_PEER_PROGRESS:${week}` }).limit(1).get();
        const progress = rows.data[0];
        const complete = progress && progress.status === "COMPLETE" && progress.domain === "V3"
          && progress.fundDomain === "TEST_SIMULATION" && progress.isTestData === true && progress.runId === run._id
          && progress.snapshotDigest === run.snapshotDigest && progress.itemCount === run.itemCount && progress.nextIndex === run.itemCount;
        if (!complete) {
          try { peer = Object.assign({ settlementDate: week }, await processSimulatedPeerBatch({ db, settlementDate: week, runtimeContext: context })); }
          catch (error) {
            const code = String(error && error.code || "V3_PEER_BATCH_FAILED");
            peerErrors.push({ settlementDate: week, error: /^[A-Z0-9_]{1,80}$/.test(code) ? code : "V3_PEER_BATCH_FAILED" });
          }
        }
      }
      week = nextWeek(week);
    }
    return { success: false, code: "V3_WEEK_HISTORY_LIMIT" };
  } catch (error) {
    const code = String(error && error.code || "WEEK_WORKER_FAILED");
    return { success: false, code: /^[A-Z0-9_]{1,80}$/.test(code) ? code : "WEEK_WORKER_FAILED" };
  }
};
