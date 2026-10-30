const cloud = require("../utils/cloud");
const userService = require("./user");

function callReplacementApi(action, data) {
  return userService.ensureCurrentUserReady().then(() => cloud.callFunction({ name: "replacementApi", data: Object.assign({ action }, data || {}) })).then((response) => {
    const result = response.result || {};
    if (!result.success) { const error = new Error(result.message || "人员顶替服务暂不可用"); error.code = result.code || "INTERNAL_ERROR"; throw error; }
    return result.data;
  });
}
function getEligibleOriginalMembers() { return callReplacementApi("getEligibleOriginalMembers"); }
function lookupReplacementUser(keyword) { return callReplacementApi("lookupReplacementUser", { keyword }); }
function submitReplacementRequest(payload) { return callReplacementApi("submitReplacementRequest", payload); }
function listMyReplacementRequests(options) { return callReplacementApi("listMyReplacementRequests", options); }
module.exports = { getEligibleOriginalMembers, lookupReplacementUser, submitReplacementRequest, listMyReplacementRequests };
