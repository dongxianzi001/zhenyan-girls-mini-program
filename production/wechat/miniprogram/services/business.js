const cloud = require("../utils/cloud");
const userService = require("./user");

function callBusinessApi(action, data) {
  return userService.ensureCurrentUserReady().then(() => cloud.callFunction({ name: "businessApi", data: Object.assign({ action }, data || {}) })).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(result.message || "经营数据加载失败");
      error.code = result.code || "INTERNAL_ERROR";
      throw error;
    }
    return result.data;
  });
}

function getMyDashboard() { return callBusinessApi("getMyDashboard"); }
function listMyRewards(options) { return callBusinessApi("listMyRewards", options); }
function listMyDirectMembers(options) { return callBusinessApi("listMyDirectMembers", options); }
function listMyTeamMembers(options) { return callBusinessApi("listMyTeamMembers", options); }
function getMyTeamMemberDetail(options) { return callBusinessApi("getMyTeamMemberDetail", options); }
function listMyTeamOrders(options) { return callBusinessApi("listMyTeamOrders", options); }

module.exports = { getMyDashboard, listMyRewards, listMyDirectMembers, listMyTeamMembers, getMyTeamMemberDetail, listMyTeamOrders };
