const cloud = require("../utils/cloud");
const userService = require("./user");

const MEMBER_MESSAGES = {
  V3_MEMBER_INCONSISTENT: "成长数据异常，请联系管理员",
  V3_MEMBER_NOT_READY: "双方需先完成会员初始化"
};

function callReferralApi(action, data) {
  return userService.ensureCurrentUserReady().then(() => cloud.callFunction({
    name: "referralApi",
    data: Object.assign({ action }, data || {})
  }).catch((error) => {
    const failure = error instanceof Error ? error : new Error("推荐服务连接失败");
    failure.referralStage = "CALL_FUNCTION_FAILED";
    throw failure;
  })).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(MEMBER_MESSAGES[result.code] || result.message || "推荐服务暂不可用");
      error.code = result.code || "INTERNAL_ERROR";
      throw error;
    }
    return result.data;
  });
}

function normalizeInviteCode(inviteCode) {
  return String(inviteCode || "").trim().toUpperCase();
}

function verifyInvite(inviteCode) {
  return callReferralApi("verifyInvite", { inviteCode: normalizeInviteCode(inviteCode) });
}

function acceptInvite(inviteCode, expectedReferrerUserId) {
  return callReferralApi("acceptInvite", { inviteCode: normalizeInviteCode(inviteCode), expectedReferrerUserId });
}

function acceptSharedInvite(inviteCode) { return callReferralApi("acceptSharedInvite", { inviteCode: normalizeInviteCode(inviteCode) }); }

function getMyReferralInfo() {
  return callReferralApi("getMyReferralInfo");
}

function getMyV3Growth() { return callReferralApi("getMyV3Growth"); }

function getMyInviteQrCode() {
  return callReferralApi("getMyInviteQrCode");
}

function listMyDirectReferrals(options) {
  return callReferralApi("listMyDirectReferrals", Object.assign({ page: 1, pageSize: 20 }, options || {}));
}

function listMyV3Team(options) { return callReferralApi("listMyV3Team", options); }
function getMyV3TeamMember(targetUserId, scope) { return callReferralApi("getMyV3TeamMember", scope ? { targetUserId, scope } : { targetUserId }); }
function listMyV3ReceivedTeamOrders(options) { return callReferralApi("listMyV3ReceivedTeamOrders", options); }
function listMyV3SimulatedTeamRewards(options) { return callReferralApi("listMyV3SimulatedTeamRewards", options); }
function listMyV3SimulatedDirectRewards(options) { return callReferralApi("listMyV3SimulatedDirectRewards", options); }

module.exports = { getMyTeamDashboard: options => callReferralApi("getMyTeamDashboard", options), verifyInvite, acceptInvite, acceptSharedInvite, getMyReferralInfo, getMyV3Growth, getMyInviteQrCode, listMyDirectReferrals, listMyV3Team, getMyV3TeamMember, listMyV3ReceivedTeamOrders, listMyV3SimulatedTeamRewards, listMyV3SimulatedDirectRewards, normalizeInviteCode };
