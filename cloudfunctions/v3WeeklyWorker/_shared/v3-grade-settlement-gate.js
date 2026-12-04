// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { isFormalOrderRuntime, matchesFundDomain } = require("./v3-formal-order-runtime");
const { monthStart } = require("./v3-manual-grant");
const { receiptMonth, followingMonth } = require("./v3-receipt-month-fence");
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, collection, id) { return (await db.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal grade-dependent settlement guard. The caller supplies the trusted
// economic timestamp appropriate to that settlement, never a client value.
// This guard does not reconstruct historical levels; callers must do that
// separately when settling a prior month.
async function assertV3GradeSettlementReady({ db, at, runtimeContext = {}, formal = false }) {
  if (formal ? !isFormalOrderRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (!date(at)) fail("V3_GRADE_TIME_INVALID");
  const control = await find(db, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
  if (!matchesFundDomain(control, formal) || control.domain !== "V3" || control.receiptWritersFenced !== true || control.approvalWritersFenced !== true
    || control.previousInstancesDrained !== true || !date(control.businessStartAt) || typeof control.firstMonth !== "string") fail("V3_GRADE_CONTROL_NOT_READY");
  monthStart(control.firstMonth);
  const startMonth = receiptMonth(control.businessStartAt); const economicMonth = receiptMonth(at);
  if ((control.firstMonth !== startMonth && control.firstMonth !== followingMonth(startMonth))
    || (control.firstMonth === startMonth && control.businessStartAt.getTime() !== monthStart(startMonth).getTime())) fail("V3_GRADE_CONTROL_NOT_READY");
  if (at < control.businessStartAt) fail("V3_GRADE_BEFORE_BUSINESS_START");
  // A mid-month launch starts with members at their new V3 initial identity;
  // the first subsequent month still requires its completed promotion run.
  if (economicMonth < control.firstMonth) {
    if (economicMonth !== startMonth || control.firstMonth !== followingMonth(startMonth)) fail("V3_GRADE_CONTROL_NOT_READY");
    return { ready: true, month: economicMonth, reason: "INITIAL_BUSINESS_MONTH" };
  }
  if (typeof control.lastCompletedMonth !== "string" || control.lastCompletedMonth < economicMonth) fail("V3_GRADE_MONTH_INCOMPLETE");
  const run = await find(db, "v3MonthlyPromotionRuns", `V3_PROMOTION_RUN:${economicMonth}`);
  if (!matchesFundDomain(run, formal) || run.domain !== "V3" || run.effectiveMonth !== economicMonth || run.status !== "COMPLETE"
    || !date(run.effectiveAt) || run.effectiveAt.getTime() !== monthStart(economicMonth).getTime()
    || run.snapshotVerified !== true || run.predecessorComplete !== true || run.receiptFenceVerified !== true
    || !Number.isSafeInteger(run.planCount) || run.planCount < 0 || run.nextIndex !== run.planCount
    || !Array.isArray(run.manualGrantIds) || !Array.isArray(run.manualGrantHashes)
    || run.manualGrantIds.length !== run.manualGrantHashes.length || run.manualNextIndex !== run.manualGrantIds.length) fail("V3_GRADE_MONTH_INCOMPLETE");
  return { ready: true, month: economicMonth, reason: "MONTH_COMPLETE" };
}
module.exports = { assertV3GradeSettlementReady };
