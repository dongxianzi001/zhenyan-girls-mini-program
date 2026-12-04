// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isFormalOrderRuntime } = require("./v3-formal-order-runtime");
const { closeFormalReceiptWeek, isFormalReceipt, hasFormalWeekCoverage } = require("./v3-formal-receipt-fence");
const { prepareFormalDirectWeek } = require("./v3-formal-direct-week");
const { postFormalDirectSettlementItem } = require("./v3-formal-wallet-credit");
const { findFormalRow: find } = require("./v3-formal-direct-source");
const { scanEvents } = require("./v3-weekly-source-scan");
const { cutoff } = require("./v3-receipt-week-fence");
const { runTransactionWithRetry } = require("./transaction-retry");

const CONTROL = "v3WeeklySettlementControl";
const CONTROL_ID = "V3_WEEK_CONTROL";
const RUNS = "v3FormalSettlementRuns";
const WEEK_MS = 7 * 86400000;
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
const weekRunId = (week) => `V3_FORMAL_DIRECT_WEEK:${week}`;

function fail(code) { throw Object.assign(new Error(code), { code }); }

function isFormalDirectWeekRuntime(env, context) {
  return env?.V3_FORMAL_DIRECT_WEEK_RELEASE === "enabled" && isFormalOrderRuntime(env, context);
}

function postingComplete(run, week) {
  return isFormalReceipt(run) && run.status === "SETTLEMENT_COMPLETE" && run.snapshotVerified === true
    && run._id === weekRunId(week) && run.settlementDate === week
    && Number.isSafeInteger(run.itemCount) && run.itemCount >= 0 && run.postedNextIndex === run.itemCount
    && run.nextIndex === run.itemCount && Array.isArray(run.itemHashes) && run.itemHashes.length === run.itemCount
    && run.walletPostingStatus === "COMPLETE" && Number.isSafeInteger(run.totalFen) && run.totalFen >= 0
    && run.postedTotalFen === run.totalFen && date(run.walletPostedAt);
}

async function readControl(db) {
  const control = await find(db, CONTROL, CONTROL_ID);
  if (!isFormalReceipt(control) || !date(control.fenceStartedAt) || control.receiptWritersFenced !== true
    || control.previousInstancesDrained !== true || typeof control.firstFormalDirectWeek !== "string"
    || (control.lastFormalDirectWeek != null && typeof control.lastFormalDirectWeek !== "string")) fail("V3_FORMAL_DIRECT_WEEK_NOT_FENCED");
  if (!hasFormalWeekCoverage(control, control.firstFormalDirectWeek)
    || (control.lastFormalDirectWeek && cutoff(control.lastFormalDirectWeek) < cutoff(control.firstFormalDirectWeek))) {
    fail("V3_FORMAL_DIRECT_WEEK_NOT_FENCED");
  }
  return control;
}

// The timer supplies only the runtime context. The period and posting
// position come from the formal control and settlement documents.
async function runFormalDirectWeek({ db, runtimeContext, now = new Date(), maxItems = 10 }) {
  if (!isFormalDirectWeekRuntime(process.env, runtimeContext)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  if (!date(now) || !Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 20) fail("V3_FORMAL_DIRECT_WEEK_LIMIT_INVALID");
  const control = await readControl(db);
  const previousWeek = control.lastFormalDirectWeek || "";
  if (previousWeek && !postingComplete(await find(db, RUNS, weekRunId(previousWeek)), previousWeek)) fail("V3_FORMAL_DIRECT_WEEK_CONFLICT");
  const week = previousWeek
    ? new Date(Date.parse(`${previousWeek}T00:00:00Z`) + WEEK_MS).toISOString().slice(0, 10)
    : control.firstFormalDirectWeek;
  const end = cutoff(week);
  if (now.getTime() < end.getTime() + 2 * 3600000) return { settlementDate: week, completed: false, reason: "NOT_DUE" };
  const runId = weekRunId(week);
  let run = await find(db, RUNS, runId);
  if (!run || run.status === "PREPARING") {
    const fence = await find(db, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${week}`);
    if (!fence || fence.status !== "CLOSED") {
      const events = await scanEvents(db, { start: new Date(end.getTime() - WEEK_MS), end });
      if (events.some((event) => !isFormalReceipt(event) || event.receivedAt < control.fenceStartedAt)) {
        fail("V3_FORMAL_DIRECT_WEEK_SOURCE_INVALID");
      }
      await closeFormalReceiptWeek({ db, week, now, runtimeContext, expectedRevision: events.length,
        expectedFenceStartedAt: control.fenceStartedAt.getTime() });
    }
    const staged = await prepareFormalDirectWeek({ db, settlementDate: week, now, maxItems });
    if (staged.itemCount || !staged.complete) return { settlementDate: week, completed: false, reason: "PREPARING", prepared: staged.nextIndex };
    run = await find(db, RUNS, runId);
  }
  let processed = 0;
  while (!postingComplete(run, week) && processed < maxItems) {
    if (!isFormalReceipt(run) || run.settlementDate !== week || run.status !== "SETTLEMENT_COMPLETE" || run.snapshotVerified !== true
      || !Number.isSafeInteger(run.postedNextIndex) || run.postedNextIndex < 0 || run.postedNextIndex >= run.itemCount) {
      fail("V3_FORMAL_DIRECT_WEEK_CONFLICT");
    }
    const index = run.postedNextIndex;
    await postFormalDirectSettlementItem({ db, runId, itemId: `${runId}:ITEM:${index}`, postingIndex: index });
    processed++;
    run = await find(db, RUNS, runId);
  }
  if (!postingComplete(run, week)) return { settlementDate: week, completed: false, reason: "POSTING", processed };
  await runTransactionWithRetry(db, async (tx) => {
    const current = await readControl(tx);
    if (!postingComplete(await find(tx, RUNS, runId), week)) fail("V3_FORMAL_DIRECT_WEEK_CONFLICT");
    if (current.lastFormalDirectWeek === week) return;
    if ((current.lastFormalDirectWeek || "") !== previousWeek || current.firstFormalDirectWeek !== control.firstFormalDirectWeek
      || current.fenceStartedAt.getTime() !== control.fenceStartedAt.getTime()) fail("V3_FORMAL_DIRECT_WEEK_CONFLICT");
    const updated = await tx.collection(CONTROL).doc(CONTROL_ID).update({ data: { lastFormalDirectWeek: week, updatedAt: db.serverDate() } });
    if (updated?.stats && updated.stats.updated !== 1) fail("V3_FORMAL_DIRECT_WEEK_CONFLICT");
  }, { step: "v3-formal-direct-week-progress" });
  return { settlementDate: week, completed: true, processed, amountFen: run.postedTotalFen };
}

module.exports = { isFormalDirectWeekRuntime, runFormalDirectWeek };
