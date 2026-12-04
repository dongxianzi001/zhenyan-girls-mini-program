const { isTestRuntime } = require("./_shared/test-runtime");
const cloud = require("wx-server-sdk");
const cloudbase = require("@cloudbase/node-sdk");
const { executeAction } = require("./lib/actions");
const { logEnvironmentDiagnostic, resolveRuntimeEnvironment } = require("./lib/environment");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const runtimeAuth = cloudbase.init({ env: cloudbase.SYMBOL_DEFAULT_ENV }).auth();

function parseOfficialContext(runtimeContext) {
  if (typeof cloudbase.parseContext !== "function") return {};
  try {
    return cloudbase.parseContext(runtimeContext) || {};
  } catch (_) {
    return {};
  }
}

function success(data) {
  return { success: true, data };
}

function failure(error) {
  console.error("[init-test-environment]", error);
  const isSafeBusinessError = Boolean(error && error.isBusinessError && error.code);
  const result = {
    success: false,
    code: isSafeBusinessError ? error.code : "INIT_TEST_ENVIRONMENT_FAILED",
    message: isSafeBusinessError
      ? String(error.message || "测试环境工具执行失败").slice(0, 300)
      : "测试环境工具执行失败，请查看云函数日志",
    retryable: false
  };
  if (isSafeBusinessError && error.code === "UPGRADE_TEST_TRANSACTION_RETRYABLE" && error.retryable === true) {
    result.retryable = true;
    result.reason = ["TRANSACTION_BUSY", "TRANSACTION_CONFLICT"].includes(error.reason) ? error.reason : "";
    result.scenarioKey = String(error.scenarioKey || "").slice(0, 50);
    result.completedOrders = Math.max(0, Number(error.completedOrders) || 0);
    result.remainingOrders = Math.max(0, Number(error.remainingOrders) || 0);
  }
  return result;
}

exports.main = async (event = {}, runtimeContext = {}) => {
  if (!isTestRuntime(process.env, runtimeContext)) return { success: false, code: "TEST_ENVIRONMENT_REQUIRED", message: "仅允许指定测试环境" };
  const diagnostic = resolveRuntimeEnvironment({
    processEnv: process.env,
    runtimeContext,
    parsedContext: parseOfficialContext(runtimeContext)
  });
  logEnvironmentDiagnostic(diagnostic);

  try {
    return success(await executeAction({
      action: event.action,
      confirmation: event.confirmation,
      userId: event.userId,
      amountFen: event.amountFen,
      scenarioKey: event.scenarioKey,
      anchorUserId: event.anchorUserId,
      diagnostic,
      getDatabase: () => cloud.database(),
      getIdentity: () => runtimeAuth.getUserInfo() || {}
    }));
  } catch (error) {
    return failure(error);
  }
};
