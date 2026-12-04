// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { isFormalMonthlyRuntime, matchesFundDomain } = require("./v3-formal-monthly-runtime");
const { closeFormalReceiptMonth } = require("./v3-formal-receipt-fence");
const { monthStart, closeV3ManualGrantMonth } = require("./v3-manual-grant");
const { receiptMonth, followingMonth, closeReceiptMonth } = require("./v3-receipt-month-fence");
const { previewMonthlyPromotions, scanV3 } = require("./v3-monthly-promotion-preview");
const { stageMonthlyPromotionPlan } = require("./v3-monthly-promotion-stage");
const { activateMonthlyPromotionRun, previousMonth } = require("./v3-monthly-promotion-activate");
const { applyMonthlyPromotionItem } = require("./v3-monthly-promotion-apply");
const { applyMonthlyManualGrant } = require("./v3-monthly-manual-apply");
const { completeMonthlyPromotionRun } = require("./v3-monthly-promotion-complete");
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal scheduled worker only. The caller supplies a trusted server time;
// configuration and fenced-writer deployment must be established separately.
// Work is bounded per invocation and resumes from durable run progress.
async function runMonthlyPromotion({ db, effectiveMonth, now = new Date(), runtimeContext = {}, formal = false, maxItems = 20 }) {
  if (formal ? !isFormalMonthlyRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const cutoff = monthStart(effectiveMonth);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now < cutoff
    || !Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 100) fail("V3_MONTH_COORDINATOR_INVALID");
  const control = await find(db, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
  if (!matchesFundDomain(control, formal) || control.domain !== "V3" || control.receiptWritersFenced !== true || control.approvalWritersFenced !== true
    || control.previousInstancesDrained !== true || !(control.businessStartAt instanceof Date)
    || !Number.isFinite(control.businessStartAt.getTime()) || control.businessStartAt > cutoff || typeof control.firstMonth !== "string") fail("V3_MONTH_CONTROL_NOT_READY");
  monthStart(control.firstMonth);
  const startMonth = receiptMonth(control.businessStartAt);
  if ((control.firstMonth !== startMonth && control.firstMonth !== followingMonth(startMonth))
    || (control.firstMonth === startMonth && control.businessStartAt.getTime() !== monthStart(startMonth).getTime())) fail("V3_MONTH_CONTROL_NOT_READY");
  const runId = `V3_PROMOTION_RUN:${effectiveMonth}`;
  let run = await find(db, "v3MonthlyPromotionRuns", runId);
  if (run && run.status === "COMPLETE") return completeMonthlyPromotionRun({ db, effectiveMonth, now, runtimeContext, formal });
  if (effectiveMonth < control.firstMonth || (control.activeMonth && control.activeMonth !== effectiveMonth)
    || (effectiveMonth === control.firstMonth ? control.lastCompletedMonth != null : control.lastCompletedMonth !== previousMonth(effectiveMonth))) fail("V3_MONTH_PREDECESSOR_INCOMPLETE");
  if (run && !matchesFundDomain(run, formal)) fail("V3_MONTH_RUN_INVALID");
  if (!run || run.status === "PREPARING") {
    // Do not create or close a misleading fence for incomplete historical
    // sources; the subsequent preview still checks the sealed count again.
    const sourceMonth = receiptMonth(new Date(cutoff.getTime() - 1));
    const fence = await find(db, "v3ReceiptMonths", `V3_RECEIPT_MONTH:${sourceMonth}`);
    const events = await scanV3(db, "v3EconomicEvents");
    const counts = new Map();
    for (const event of events) {
      if (!(event.receivedAt instanceof Date) || !Number.isFinite(event.receivedAt.getTime())) fail("V3_MONTH_EVENT_INVALID");
      const month = receiptMonth(event.receivedAt);
      if (month < effectiveMonth) {
        if (!matchesFundDomain(event, formal) || (formal && event.receivedAt < control.businessStartAt)) fail("V3_MONTH_EVENT_INVALID");
        counts.set(month, (counts.get(month) || 0) + 1);
      }
    }
    const fences = await scanV3(db, "v3ReceiptMonths");
    const months = new Set([...counts.keys(), sourceMonth]);
    for (const previous of fences) {
      if (typeof previous.month !== "string") fail("V3_MONTH_RECEIPTS_NOT_FENCED");
      monthStart(previous.month);
      if (previous.month < effectiveMonth) months.add(previous.month);
    }
    for (const month of months) {
      const record = month === sourceMonth ? fence : await find(db, "v3ReceiptMonths", `V3_RECEIPT_MONTH:${month}`);
      const count = counts.get(month) || 0;
      if ((!record && (count !== 0 || month !== sourceMonth)) || (record && (!matchesFundDomain(record, formal) || record.domain !== "V3" || record.month !== month
        || !Number.isSafeInteger(record.revision) || record.revision !== count))) fail("V3_MONTH_RECEIPT_COUNT_MISMATCH");
      if (month !== sourceMonth && record && (record.status !== "CLOSED" || !(record.closedAt instanceof Date)
        || !Number.isFinite(record.closedAt.getTime()) || record.closedAt < monthStart(followingMonth(month)))) fail("V3_MONTH_RECEIPTS_NOT_FENCED");
    }
    const grantFence = await find(db, "v3ManualGrantMonths", `V3_GRANT_MONTH:${effectiveMonth}`);
    const grants = await scanV3(db, "v3ManualGradeGrants");
    let grantCount = 0;
    for (const grant of grants) {
      monthStart(grant.effectiveMonth);
      if (grant.effectiveMonth === effectiveMonth) {
        if (!matchesFundDomain(grant, formal) || grant.status !== "APPROVED") fail("V3_MONTH_MANUAL_INVALID");
        grantCount += 1;
      }
    }
    if ((!grantFence && grantCount !== 0) || (grantFence && (!matchesFundDomain(grantFence, formal) || grantFence.domain !== "V3" || grantFence.month !== effectiveMonth
      || !Number.isSafeInteger(grantFence.revision) || grantFence.revision !== grantCount))) fail("V3_MONTH_GRANT_COUNT_MISMATCH");
    if (formal) await closeFormalReceiptMonth({ db, month: sourceMonth, now, runtimeContext, expectedRevision: counts.get(sourceMonth) || 0 });
    else await closeReceiptMonth({ db, month: sourceMonth, now, runtimeContext });
    await closeV3ManualGrantMonth({ db, month: effectiveMonth, now, runtimeContext, formal, expectedRevision: grantCount });
    const preview = await previewMonthlyPromotions({ db, effectiveMonth, now, runtimeContext, formal });
    await stageMonthlyPromotionPlan({ db, preview, now, runtimeContext, formal });
    await activateMonthlyPromotionRun({ db, effectiveMonth, now, runtimeContext, formal });
  } else if (run.status !== "APPLYING") fail("V3_MONTH_RUN_INVALID");
  let processed = 0;
  while (processed < maxItems) {
    run = await find(db, "v3MonthlyPromotionRuns", runId);
    if (!matchesFundDomain(run, formal) || run.status !== "APPLYING") {
      if (run && run.status === "COMPLETE") return completeMonthlyPromotionRun({ db, effectiveMonth, now, runtimeContext, formal });
      fail("V3_MONTH_RUN_INVALID");
    }
    if (run.nextIndex < run.planCount) await applyMonthlyPromotionItem({ db, effectiveMonth, index: run.nextIndex, now, runtimeContext, formal });
    else if (Array.isArray(run.manualGrantIds) && run.manualNextIndex < run.manualGrantIds.length) {
      await applyMonthlyManualGrant({ db, effectiveMonth, index: run.manualNextIndex, now, runtimeContext, formal });
    } else return completeMonthlyPromotionRun({ db, effectiveMonth, now, runtimeContext, formal });
    processed += 1;
  }
  return { completed: false, reason: "MORE_WORK", processed };
}
module.exports = { runMonthlyPromotion };
