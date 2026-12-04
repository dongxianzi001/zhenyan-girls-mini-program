const { isTestRuntime } = require("./_shared/test-runtime");
const { isFormalOrderRuntime } = require("./_shared/v3-formal-order-runtime");
const cloud = require("wx-server-sdk");
const { normalizeHomeConfig } = require("./_shared/home-config");
const { isFormalHomeRuntime, readFormalHomeConfig } = require("./_shared/v3-formal-home-config");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }

async function getHomeConfig() {
  try {
    const result = await db.collection("homeConfigs").where({ enabled: true }).limit(1).get();
    return normalizeHomeConfig(result.data && result.data[0]);
  } catch (error) {
    // A missing optional collection must not make the consumer homepage unavailable.
    console.warn("homeConfigApi fallback", error && error.message);
    return normalizeHomeConfig();
  }
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = isFormalOrderRuntime(process.env, context);
  if (!test && !formal) {
    return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用首页配置服务");
  }
  if (event.action !== "getHomeConfig") return failure("INVALID_ACTION", "不支持的请求类型");
  try {
    if (isFormalHomeRuntime(process.env, context)) {
      const { config } = await readFormalHomeConfig(db);
      return success(config.enabled ? config : normalizeHomeConfig());
    }
    return success(await getHomeConfig());
  } catch (error) {
    console.error("homeConfigApi failed", error && error.message);
    return failure("SERVICE_UNAVAILABLE", "首页配置暂时不可用，请稍后重试");
  }
};
