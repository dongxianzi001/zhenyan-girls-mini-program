const cloud = require("../utils/cloud");

let bootstrapPromise = null;
let bootstrapResult = null;

function callUserApi(action, data) {
  return cloud.callFunction({
    name: "userApi",
    data: Object.assign({ action }, data || {})
  }).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(result.message || "用户服务暂不可用");
      error.code = result.code || "INTERNAL_ERROR";
      throw error;
    }
    return result.data;
  });
}

function ensureCurrentUserReady() {
  if (bootstrapResult) return Promise.resolve(bootstrapResult);
  if (bootstrapPromise) return bootstrapPromise;

  const current = cloud.getCloudReadyPromise()
    .then(() => callUserApi("ensureUser"))
    .then((data) => {
      bootstrapResult = data;
      return data;
    })
    .catch((error) => {
      if (!error.code) error.code = "USER_BOOTSTRAP_FAILED";
      throw error;
    })
    .finally(() => {
      if (bootstrapPromise === current) bootstrapPromise = null;
    });
  bootstrapPromise = current;
  return current;
}

function ensureUser() {
  return ensureCurrentUserReady();
}

function getProfile() {
  return ensureCurrentUserReady().then(() => callUserApi("getProfile"));
}

function updateProfile(data) {
  return ensureCurrentUserReady().then(() => callUserApi("updateProfile", { profile: data || {} }));
}

module.exports = { ensureUser, ensureCurrentUserReady, getProfile, updateProfile };
