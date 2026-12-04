const { isTestRuntime } = require("./_shared/test-runtime");
const { isFormalOrderRuntime } = require("./_shared/v3-formal-order-runtime");
const { runV3EconomicWorker } = require("./_shared/v3-economic-worker");
const { authenticateTimer } = require("./_shared/v3-timer-auth");
const cloud = require("wx-server-sdk");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = isFormalOrderRuntime(process.env, context);
  if (!test && !formal) return { success: false, code: "TEST_ENVIRONMENT_REQUIRED" };
  const authError = authenticateTimer(event, process.env.V3_TIMER_TOKEN);
  if (authError) return { success: false, code: authError };
  try {
    return { success: true, data: await runV3EconomicWorker({ db, runtimeContext: context, formal }) };
  } catch (error) {
    const code = String(error && error.code || "WORKER_FAILED");
    return { success: false, code: /^[A-Z0-9_]{1,80}$/.test(code) ? code : "WORKER_FAILED" };
  }
};
