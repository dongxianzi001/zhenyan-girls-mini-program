const cloud = require("../utils/cloud");
const { withTimeout } = require("../utils/timeout");

let bootstrapPromise = null;
let bootstrapResult = null;
let profileRevision = 0;

const MEMBER_MESSAGES = {
  USER_IDENTITY_AMBIGUOUS: "用户身份存在重复记录，暂不能初始化会员",
  V3_MEMBER_INCONSISTENT: "会员身份记录不一致，请联系管理员"
};

function callUserApi(action, data) {
  return cloud.callFunction({
    name: "userApi",
    data: Object.assign({ action }, data || {})
  }).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(MEMBER_MESSAGES[result.code] || result.message || "用户服务暂不可用");
      error.code = result.code || "INTERNAL_ERROR";
      throw error;
    }
    return result.data;
  });
}

function ensureCurrentUserReady() {
  if (bootstrapResult) return Promise.resolve(bootstrapResult);
  if (bootstrapPromise) return bootstrapPromise;

  const current = withTimeout(cloud.getCloudReadyPromise(), 10000)
    .then(() => withTimeout(callUserApi("ensureUser"), 10000))
    .then((data) => withTimeout(callUserApi("ensureV3Member"), 10000).then((v3) => {
      const userId = data && data.user && data.user._id;
      if (typeof userId !== "string" || !userId.trim() || userId !== userId.trim()
        || !v3 || !v3.member || v3.member.domain !== "V3" || v3.member.userId !== userId) {
        const error = new Error("会员身份校验失败");
        error.code = "V3_MEMBER_IDENTITY_INVALID";
        throw error;
      }
      return Object.assign({}, data, { v3Member: v3.member });
    }))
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
  return ensureCurrentUserReady().then(() => callUserApi("updateProfile", { profile: data || {} })).then((result) => {
    if (bootstrapResult && result && result.user) bootstrapResult = Object.assign({}, bootstrapResult, { user: Object.assign({}, bootstrapResult.user, result.user) });
    profileRevision += 1;
    return result;
  });
}

function getProfileRevision() { return profileRevision; }

module.exports = { ensureUser, ensureCurrentUserReady, getProfile, updateProfile, getProfileRevision };
