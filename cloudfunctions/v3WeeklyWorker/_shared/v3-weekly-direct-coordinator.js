// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { cutoff, closeReceiptWeek } = require("./v3-receipt-week-fence");
const { scanEvents } = require("./v3-weekly-source-scan");
const { stageDirectWeek, verifyDirectWeek } = require("./v3-weekly-direct-stage");
const { postDirectWeekItem } = require("./v3-weekly-direct-post");
const { completeDirectWeek } = require("./v3-weekly-direct-complete");
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal TEST-only coordinator: `now` and the trigger must be trusted by caller.
async function runDirectWeek({ db, settlementDate, now = new Date(), runtimeContext = {}, maxItems = 20 }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const end = cutoff(settlementDate), start = new Date(end.getTime() - 7 * 86400000);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now.getTime() < end.getTime() + 2 * 3600000
    || !Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 100) fail("V3_WEEK_COORDINATOR_INVALID");
  const control = await find(db, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
  if (!control || control.domain !== "V3" || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
    || !(control.fenceStartedAt instanceof Date) || !Number.isFinite(control.fenceStartedAt.getTime()) || control.fenceStartedAt > start) fail("V3_WEEK_CONTROL_NOT_READY");
  const runId = `V3_SIM_DIRECT_WEEK:${settlementDate}`;
  let run = await find(db, "v3SimulatedDirectWeeklyRuns", runId);
  if (run && run.status === "SIMULATION_COMPLETE") return completeDirectWeek({ db, settlementDate, now, runtimeContext });
  if (!run || run.status === "PREPARING") {
    const fence = await find(db, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`);
    if (!run || !fence || fence.status !== "CLOSED") {
      const events = await scanEvents(db, { start, end });
      if ((!fence && events.length !== 0) || (fence && (fence.domain !== "V3" || fence.week !== settlementDate
        || !Number.isSafeInteger(fence.revision) || fence.revision !== events.length))) fail("V3_WEEK_RECEIPT_COUNT_MISMATCH");
      await closeReceiptWeek({ db, week: settlementDate, now, runtimeContext });
    }
    const staged = await stageDirectWeek({ db, settlementDate, now, runtimeContext, maxItems });
    if (!staged.stagedComplete) return { completed: false, reason: "MORE_WORK", processed: staged.processed };
    await verifyDirectWeek({ db, settlementDate, now, runtimeContext });
  } else if (run.status !== "VERIFIED") fail("V3_DIRECT_WEEK_RUN_INVALID");
  let processed = 0;
  while (processed < maxItems) {
    run = await find(db, "v3SimulatedDirectWeeklyRuns", runId);
    if (run && run.status === "SIMULATION_COMPLETE") return completeDirectWeek({ db, settlementDate, now, runtimeContext });
    if (!run || run.status !== "VERIFIED" || !Number.isSafeInteger(run.nextIndex) || !Number.isSafeInteger(run.itemCount)
      || run.nextIndex < 0 || run.nextIndex > run.itemCount) fail("V3_DIRECT_WEEK_RUN_INVALID");
    if (run.nextIndex === run.itemCount) return completeDirectWeek({ db, settlementDate, now, runtimeContext });
    await postDirectWeekItem({ db, settlementDate, index: run.nextIndex, now, runtimeContext });
    processed++;
  }
  return { completed: false, reason: "MORE_WORK", processed };
}
module.exports = { runDirectWeek };
