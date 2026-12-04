const targets = require("./environment-targets");
const buildTargetConfig = require("./build-target");

const TEST_ENV_ERROR = "TEST_CLOUDBASE_ENV_ID_NOT_CONFIGURED";
const BUILD_TARGET_ERROR = "MINIPROGRAM_BUILD_TARGET_INVALID";
const DEVELOPMENT_BUILD_TARGET = "development";
const PRODUCTION_REVIEW_BUILD_TARGET = "production-review";
const PRODUCTION_RELEASE_BUILD_TARGET = "production-release";

function clean(value) { return String(value || "").trim(); }

function resolveCloudEnvironment(envVersion, testEnvId, requestedBuildTarget) {
  const version = clean(envVersion);
  const buildTarget = clean(requestedBuildTarget === undefined ? buildTargetConfig.BUILD_TARGET : requestedBuildTarget);
  if (![DEVELOPMENT_BUILD_TARGET, PRODUCTION_REVIEW_BUILD_TARGET, PRODUCTION_RELEASE_BUILD_TARGET].includes(buildTarget)) {
    return { valid: false, envVersion: version, envId: "", environmentName: "unknown", label: "构建目标无效", errorCode: BUILD_TARGET_ERROR, buildTarget };
  }
  if (buildTarget === PRODUCTION_RELEASE_BUILD_TARGET) {
    if (!["develop", "trial", "release"].includes(version) || testEnvId !== undefined) {
      return { valid: false, envVersion: version, envId: "", environmentName: "unknown", label: "小程序运行版本无效", errorCode: "PRODUCTION_RELEASE_RUNTIME_REQUIRED", buildTarget };
    }
    if (version === "trial" || version === "release") {
      return { valid: true, envVersion: version, envId: targets.PRODUCTION_CLOUDBASE_ENV_ID, environmentName: "production", label: "正式环境", errorCode: "", buildTarget };
    }
  }
  const expectedTestEnvId = "zhenyan-test-d2grtc0azb3718b06";
  const envId = clean(testEnvId === undefined ? targets.TEST_CLOUDBASE_ENV_ID : testEnvId);
  if (buildTarget === PRODUCTION_REVIEW_BUILD_TARGET || !["develop", "trial"].includes(version)) {
    return { valid: false, envVersion: version, envId: "", environmentName: "unknown", label: "仅允许开发或体验版测试环境", errorCode: "TEST_ONLY_RUNTIME_REQUIRED", buildTarget };
  }
  if (envId !== expectedTestEnvId) {
    return { valid: false, envVersion: version, envId: "", environmentName: "test", label: "测试环境配置无效", errorCode: TEST_ENV_ERROR, buildTarget };
  }
  return { valid: true, envVersion: version, envId: expectedTestEnvId, environmentName: "test", label: "测试环境", errorCode: "", buildTarget };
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
  PRODUCTION_RELEASE_BUILD_TARGET,
  BUILD_TARGET: buildTargetConfig.BUILD_TARGET,
  resolveCloudEnvironment,
  resolveCurrentEnvironment,
  getEnvVersion,
  PRODUCTION_CLOUDBASE_ENV_ID: targets.PRODUCTION_CLOUDBASE_ENV_ID
};
