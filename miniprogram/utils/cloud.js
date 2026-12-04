const environmentConfig = require("../config/environment");
function environmentError(code) {
  const error = new Error(code || "CLOUDBASE_ENVIRONMENT_NOT_READY");
  error.code = code || "CLOUDBASE_ENVIRONMENT_NOT_READY";
  return error;
}

let initializationStarted = false;
let readyEnvironment = null;
let resolveCloudReady;
let rejectCloudReady;
const cloudReadyPromise = new Promise((resolve, reject) => {
  resolveCloudReady = resolve;
  rejectCloudReady = reject;
});

// Invalid configuration still fails closed; this handler only prevents an
// unrelated unhandled-rejection warning before the first caller awaits it.
cloudReadyPromise.catch(() => {});

function getCloudEnvironment() {
  if (readyEnvironment) return readyEnvironment;
  try {
    const app = getApp();
    return app && app.globalData && app.globalData.cloudEnvironment || null;
  } catch (error) {
    return null;
  }
}

function initCloudOnce(environment) {
  if (initializationStarted) return cloudReadyPromise;
  initializationStarted = true;

  const actual = environmentConfig.resolveCurrentEnvironment();
  if (!environment || !actual.valid || environment.valid !== true || environment.envId !== actual.envId) {
    rejectCloudReady(environmentError(actual.errorCode || environment?.errorCode));
    return cloudReadyPromise;
  }
  if (!wx.cloud || typeof wx.cloud.init !== "function") {
    rejectCloudReady(environmentError("WECHAT_CLOUD_NOT_AVAILABLE"));
    return cloudReadyPromise;
  }

  try {
    wx.cloud.init({ env: actual.envId, traceUser: true });
    readyEnvironment = actual;
    resolveCloudReady(actual);
  } catch (error) {
    rejectCloudReady(error);
  }
  return cloudReadyPromise;
}

function getCloudReadyPromise() {
  return cloudReadyPromise;
}

function assertCloudReady() {
  const actual = environmentConfig.resolveCurrentEnvironment();
  if (!readyEnvironment || !actual.valid || readyEnvironment.envId !== actual.envId) {
    throw environmentError(actual.errorCode || "CLOUDBASE_ENVIRONMENT_MISMATCH");
  }
  return readyEnvironment;
}

function assertCloudOptions(options) {
  const environment = assertCloudReady();
  const config = options && options.config;
  if (config && Object.prototype.hasOwnProperty.call(config, "env")
    && config.env !== environment.envId) {
    throw environmentError(environment.environmentName === "test" ? "TEST_ONLY_RUNTIME_REQUIRED" : "CLOUDBASE_ENVIRONMENT_MISMATCH");
  }
}

function callFunction(options) {
  return getCloudReadyPromise().then((environment) => {
    assertCloudOptions(options);
    if (environment.environmentName !== "production") return wx.cloud.callFunction(options);
    return wx.cloud.callFunction({ ...options, data: { ...options.data, zhenyanClientVersion: 3 } });
  });
}

function uploadFile(options) {
  return getCloudReadyPromise().then(() => { assertCloudOptions(options); return wx.cloud.uploadFile(options); });
}

function getTempFileURL(fileList) {
  return getCloudReadyPromise().then((environment) => {
    assertCloudReady();
    const prefix = `cloud://${environment.envId}.`;
    if (fileList.some((id) => !id.startsWith(prefix))) throw environmentError("CLOUDBASE_ENVIRONMENT_MISMATCH");
    return wx.cloud.getTempFileURL({ fileList });
  });
}

module.exports = {
  initCloudOnce,
  getCloudReadyPromise,
  assertCloudReady,
  callFunction,
  uploadFile,
  getTempFileURL,
  getCloudEnvironment
};
