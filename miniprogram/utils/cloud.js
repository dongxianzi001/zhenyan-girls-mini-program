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

  if (!environment || environment.valid !== true || !environment.envId) {
    rejectCloudReady(environmentError(environment && environment.errorCode));
    return cloudReadyPromise;
  }
  if (!wx.cloud || typeof wx.cloud.init !== "function") {
    rejectCloudReady(environmentError("WECHAT_CLOUD_NOT_AVAILABLE"));
    return cloudReadyPromise;
  }

  try {
    wx.cloud.init({ env: environment.envId, traceUser: true });
    readyEnvironment = environment;
    resolveCloudReady(environment);
  } catch (error) {
    rejectCloudReady(error);
  }
  return cloudReadyPromise;
}

function getCloudReadyPromise() {
  return cloudReadyPromise;
}

function assertCloudReady() {
  if (!readyEnvironment) throw environmentError();
  return readyEnvironment;
}

function callFunction(options) {
  return getCloudReadyPromise().then(() => wx.cloud.callFunction(options));
}

function uploadFile(options) {
  return getCloudReadyPromise().then(() => wx.cloud.uploadFile(options));
}

module.exports = {
  initCloudOnce,
  getCloudReadyPromise,
  assertCloudReady,
  callFunction,
  uploadFile,
  getCloudEnvironment
};
