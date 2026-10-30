const targets = require("./environment-targets");
const buildTargetConfig = require("./build-target");

const TEST_ENV_ERROR = "TEST_CLOUDBASE_ENV_ID_NOT_CONFIGURED";
const BUILD_TARGET_ERROR = "MINIPROGRAM_BUILD_TARGET_INVALID";
const DEVELOPMENT_BUILD_TARGET = "development";
const PRODUCTION_REVIEW_BUILD_TARGET = "production-review";

function clean(value) { return String(value || "").trim(); }

function resolveCloudEnvironment(envVersion, testEnvId, requestedBuildTarget) {
  const version = clean(envVersion);
  const buildTarget = clean(requestedBuildTarget === undefined ? buildTargetConfig.BUILD_TARGET : requestedBuildTarget);
  if (buildTarget !== DEVELOPMENT_BUILD_TARGET && buildTarget !== PRODUCTION_REVIEW_BUILD_TARGET) {
    return { valid: false, envVersion: version, envId: "", environmentName: "unknown", label: "构建目标无效", errorCode: BUILD_TARGET_ERROR, buildTarget };
  }
  if (buildTarget === PRODUCTION_REVIEW_BUILD_TARGET) {
    return { valid: true, envVersion: version, envId: targets.PRODUCTION_CLOUDBASE_ENV_ID, environmentName: "production", label: "生产环境（微信审核构建）", errorCode: "", buildTarget };
  }
  if (version === "trial" || version === "release") {
    return { valid: true, envVersion: version, envId: targets.PRODUCTION_CLOUDBASE_ENV_ID, environmentName: "production", label: "生产环境", errorCode: "", buildTarget };
  }
  if (version === "develop") {
    const envId = clean(testEnvId === undefined ? targets.TEST_CLOUDBASE_ENV_ID : testEnvId);
    if (!envId || envId === targets.PRODUCTION_CLOUDBASE_ENV_ID) {
      return { valid: false, envVersion: version, envId: "", environmentName: "test", label: "测试环境未配置", errorCode: TEST_ENV_ERROR, buildTarget };
    }
    return { valid: true, envVersion: version, envId, environmentName: "test", label: "测试环境", errorCode: "", buildTarget };
  }
  return { valid: false, envVersion: version, envId: "", environmentName: "unknown", label: "运行环境无效", errorCode: "MINIPROGRAM_ENV_VERSION_INVALID", buildTarget };
}

function getEnvVersion() {
  try {
    const account = wx.getAccountInfoSync();
    return clean(account && account.miniProgram && account.miniProgram.envVersion);
  } catch (error) {
    return "";
  }
}

function resolveCurrentEnvironment() { return resolveCloudEnvironment(getEnvVersion()); }

module.exports = {
  TEST_ENV_ERROR,
  BUILD_TARGET_ERROR,
  DEVELOPMENT_BUILD_TARGET,
  PRODUCTION_REVIEW_BUILD_TARGET,
  BUILD_TARGET: buildTargetConfig.BUILD_TARGET,
  resolveCloudEnvironment,
  resolveCurrentEnvironment,
  getEnvVersion,
  PRODUCTION_CLOUDBASE_ENV_ID: targets.PRODUCTION_CLOUDBASE_ENV_ID
};
