const cloud = require("../utils/cloud");
const userService = require("./user");

function callReferralApi(action, data) {
  return userService.ensureCurrentUserReady().then(() => cloud.callFunction({
    name: "referralApi",
    data: Object.assign({ action }, data || {})
  })).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(result.message || "推荐服务暂不可用");
      error.code = result.code || "INTERNAL_ERROR";
      throw error;
    }
    return result.data;
  });
}

function normalizeInviteCode(inviteCode) {
  return String(inviteCode || "").trim().toUpperCase();
}

function acceptInvite(inviteCode) {
  return callReferralApi("acceptInvite", { inviteCode: normalizeInviteCode(inviteCode) });
}

function getMyReferralInfo() {
  return callReferralApi("getMyReferralInfo");
}

function getMyInviteQrCode() {
  return callReferralApi("getMyInviteQrCode");
}

function listMyDirectReferrals(options) {
  return callReferralApi("listMyDirectReferrals", Object.assign({ page: 1, pageSize: 20 }, options || {}));
}

module.exports = { acceptInvite, getMyReferralInfo, getMyInviteQrCode, listMyDirectReferrals, normalizeInviteCode };
