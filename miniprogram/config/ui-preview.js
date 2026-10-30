// DEV ONLY: this local switch is ignored unless the mini program runs as develop.
const buildTargetConfig = require("./build-target");

const UI_PREVIEW_MODE = false;
const STORAGE_KEY = "businessUiPreviewScenario";
const SCENARIOS = ["empty", "small", "mature"];

function isUiPreviewAllowed(envVersion, enabled, requestedBuildTarget) {
  const buildTarget = String(requestedBuildTarget === undefined ? buildTargetConfig.BUILD_TARGET : requestedBuildTarget || "").trim();
  return buildTarget === "development" && envVersion === "develop" && enabled === true;
}

function getEnvVersion() {
  try {
    const account = wx.getAccountInfoSync();
    return account && account.miniProgram && account.miniProgram.envVersion || "";
  } catch (error) {
    return "";
  }
}

function getUiPreviewState() {
  let cloudEnvironment = null;
  try { const app = getApp(); cloudEnvironment = app && app.globalData && app.globalData.cloudEnvironment; } catch (error) {}
  const available = isUiPreviewAllowed(getEnvVersion(), UI_PREVIEW_MODE) && cloudEnvironment && cloudEnvironment.valid === true && cloudEnvironment.environmentName === "test";
  if (!available) return { available: false, enabled: false, scenario: "" };
  const stored = wx.getStorageSync(STORAGE_KEY);
  const scenario = SCENARIOS.includes(stored) ? stored : "mature";
  return { available: true, enabled: true, scenario };
}

function setUiPreviewScenario(scenario) {
  if (!getUiPreviewState().available || !SCENARIOS.includes(scenario)) return false;
  wx.setStorageSync(STORAGE_KEY, scenario);
  return true;
}

module.exports = {
  UI_PREVIEW_MODE,
  SCENARIOS,
  isUiPreviewAllowed,
  getUiPreviewState,
  setUiPreviewScenario
};
