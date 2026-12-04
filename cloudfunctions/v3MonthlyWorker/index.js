const { isTestRuntime } = require("./_shared/test-runtime");
const { isFormalMonthlyRuntime, matchesFundDomain } = require("./_shared/v3-formal-monthly-runtime");
const { monthStart } = require("./_shared/v3-manual-grant");
const { followingMonth } = require("./_shared/v3-receipt-month-fence");
const { runMonthlyPromotion } = require("./_shared/v3-monthly-promotion-coordinator");
const { authenticateTimer } = require("./_shared/v3-timer-auth");
const cloud = require("wx-server-sdk");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = isFormalMonthlyRuntime(process.env, context);
  if (!test && !formal) return { success: false, code: "TEST_ENVIRONMENT_REQUIRED" };
  const authError = authenticateTimer(event, process.env.V3_TIMER_TOKEN);
  if (authError) return { success: false, code: authError };
  try {
    const rows = await db.collection("v3MonthlyPromotionControl").where({ _id: "V3_PROMOTION_CONTROL" }).limit(1).get();
    const control = rows.data[0];
    if (!matchesFundDomain(control, formal) || control.domain !== "V3" || typeof control.firstMonth !== "string") return { success: false, code: "V3_MONTH_CONTROL_NOT_READY" };
    monthStart(control.firstMonth);
    const month = control.lastCompletedMonth == null ? control.firstMonth : followingMonth(control.lastCompletedMonth);
    if (control.activeMonth && control.activeMonth !== month) return { success: false, code: "V3_MONTH_PREDECESSOR_INCOMPLETE" };
    const now = new Date();
    if (now < monthStart(month)) return { success: true, data: { processed: false, reason: "NOT_DUE", month } };
    const result = await runMonthlyPromotion({ db, effectiveMonth: month, now, runtimeContext: context, formal });
    return { success: true, data: Object.assign({ month }, result) };
  } catch (error) {
    const code = String(error && error.code || "MONTH_WORKER_FAILED");
    return { success: false, code: /^[A-Z0-9_]{1,80}$/.test(code) ? code : "MONTH_WORKER_FAILED" };
  }
};
