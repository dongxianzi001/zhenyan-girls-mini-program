// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { cutoff, closeReceiptWeek } = require("./v3-receipt-week-fence");
const { scanEvents } = require("./v3-weekly-source-scan");
const { stageSimulatedWeek } = require("./v3-weekly-snapshot-stage");
const { verifySimulatedWeek } = require("./v3-weekly-snapshot-verify");
const { postSimulatedWeeklyItem } = require("./v3-weekly-simulated-post");
const { completeSimulatedWeek } = require("./v3-weekly-simulated-complete");
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal coordinator: caller must use a trusted clock, never event input.
// Runs only simulation; platform timer authentication and deployment control
// must be established independently before exposing any worker.
async function runSimulatedWeek({ db, settlementDate, now = new Date(), runtimeContext = {}, maxItems = 20 }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const end = cutoff(settlementDate), start = new Date(end.getTime() - 7 * 86400000);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now.getTime() < end.getTime() + 2 * 3600000
    || !Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 100) fail("V3_WEEK_COORDINATOR_INVALID");
  const control = await find(db, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
  if (!control || control.domain !== "V3" || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
    || !(control.fenceStartedAt instanceof Date) || !Number.isFinite(control.fenceStartedAt.getTime()) || control.fenceStartedAt > start) fail("V3_WEEK_CONTROL_NOT_READY");
  const runId = `V3_SIM_WEEK:${settlementDate}`;
  let run = await find(db, "v3SimulatedWeeklyRuns", runId);
  if (run && run.status === "SIMULATION_COMPLETE") return completeSimulatedWeek({ db, settlementDate, now, runtimeContext });
  if (!run || run.status === "PREPARING") {
    // Check historical source completeness before sealing the week; the
    // normal source scan verifies the closed fence again before settlement.
    const fence = await find(db, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`);
    if (!run || !fence || fence.status !== "CLOSED") {
      const events = await scanEvents(db, { start, end });
      const count = events.length;
      if ((!fence && count !== 0) || (fence && (fence.domain !== "V3" || fence.week !== settlementDate
        || !Number.isSafeInteger(fence.revision) || fence.revision !== count))) fail("V3_WEEK_RECEIPT_COUNT_MISMATCH");
      await closeReceiptWeek({ db, week: settlementDate, now, runtimeContext });
    }
    const staged = await stageSimulatedWeek({ db, settlementDate, now, runtimeContext, maxItems });
    if (!staged.stagedComplete) return { completed: false, reason: "MORE_WORK", processed: staged.processed };
    await verifySimulatedWeek({ db, settlementDate, now, runtimeContext });
  } else if (run.status !== "VERIFIED") fail("V3_WEEK_RUN_INVALID");
  let processed = 0;
  while (processed < maxItems) {
    run = await find(db, "v3SimulatedWeeklyRuns", runId);
    if (run && run.status === "SIMULATION_COMPLETE") return completeSimulatedWeek({ db, settlementDate, now, runtimeContext });
    if (!run || run.status !== "VERIFIED" || !Number.isSafeInteger(run.nextIndex) || !Number.isSafeInteger(run.itemCount)
      || run.nextIndex < 0 || run.nextIndex > run.itemCount) fail("V3_WEEK_RUN_INVALID");
    if (run.nextIndex === run.itemCount) return completeSimulatedWeek({ db, settlementDate, now, runtimeContext });
    await postSimulatedWeeklyItem({ db, settlementDate, index: run.nextIndex, now, runtimeContext });
    processed++;
  }
  return { completed: false, reason: "MORE_WORK", processed };
}
module.exports = { runSimulatedWeek };
