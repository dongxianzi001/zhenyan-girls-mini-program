const { isTestRuntime } = require("./_shared/test-runtime");
const { inFormalEnvironment } = require("./_shared/v3-formal-order-runtime");
const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = process.env.V3_FORMAL_ADMIN_RELEASE === "enabled" && inFormalEnvironment(process.env, context);
  if (!test && !formal) return { success: false, code: "TEST_ENVIRONMENT_REQUIRED", message: "当前环境未启用管理后台" };
  if (event.action !== "getAdminStatus") {
    return { success: false, code: "INVALID_REQUEST", message: "Unsupported action" };
  }
  try {
    const result = await adminIdentity.isAdmin(db, context);
    return { success: true, data: { isAdmin: result.isAdmin === true } };
  } catch (error) {
    console.error("adminAuthApi failed", error);
    return { success: false, code: "INTERNAL_ERROR", message: "Admin authentication service unavailable" };
  }
};
