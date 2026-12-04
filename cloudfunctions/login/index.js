const { isTestRuntime } = require("./_shared/test-runtime");
const cloud = require("wx-server-sdk");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async (_event = {}, context = {}) => {
  if (!isTestRuntime(process.env, context)) return { success: false, code: "TEST_ENVIRONMENT_REQUIRED", message: "仅允许指定测试环境" };
  const { OPENID, APPID, UNIONID } = cloud.getWXContext();
  return {
    openid: OPENID,
    appid: APPID,
    unionid: UNIONID || undefined
  };
};
