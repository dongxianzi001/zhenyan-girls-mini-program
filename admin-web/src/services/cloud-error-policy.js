const API_MESSAGES = {
  ADMIN_FORBIDDEN: "当前账号没有管理权限",
  INTERNAL_ERROR: "服务暂不可用，请稍后重试",
  NETWORK_ERROR: "网络连接异常，请稍后重试",
  TRANSACTION_BUSY: "系统事务繁忙，请稍后重试",
  TRANSACTION_CONFLICT: "系统事务繁忙，请稍后重试"
};

function text(value) {
  return typeof value === "string" ? value.trim().slice(0, 300) : "";
}

export function createCloudFunctionError(name, data, result) {
  const code = text(result && result.code) || "INTERNAL_ERROR";
  const safeMessage = text(result && result.message);
  const userMessage = code === "INTERNAL_ERROR"
    ? API_MESSAGES.INTERNAL_ERROR
    : safeMessage || API_MESSAGES[code] || API_MESSAGES.INTERNAL_ERROR;
  const error = new Error(userMessage);
  error.code = code;
  error.safeMessage = safeMessage;
  error.functionName = text(name);
  error.action = text(data && data.action);
  error.retryable = result && result.retryable === true;
  error.reason = text(result && result.reason);
  error.scenarioKey = text(result && result.scenarioKey);
  error.completedOrders = Math.max(0, Number(result && result.completedOrders) || 0);
  error.remainingOrders = Math.max(0, Number(result && result.remainingOrders) || 0);
  return error;
}

export function reportCloudFunctionError(error, development, logger = console) {
  if (!development || !logger || typeof logger.error !== "function") return;
  logger.error("[admin-cloud-function]", {
    functionName: text(error && error.functionName),
    action: text(error && error.action),
    code: text(error && error.code) || "INTERNAL_ERROR",
    safeMessage: text(error && error.safeMessage)
  });
}
