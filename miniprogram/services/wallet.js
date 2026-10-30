const cloud = require("../utils/cloud");
const userService = require("./user");

function callWalletApi(action, data) {
  return userService.ensureCurrentUserReady().then(() => cloud.callFunction({ name: "walletApi", data: Object.assign({ action }, data || {}) })).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(result.message || "奖励结算服务暂时不可用");
      error.code = result.code || "INTERNAL_ERROR";
      throw error;
    }
    return result.data;
  });
}

function getMyWallet(options) { return callWalletApi("getMyWallet", options); }
function applyWithdraw(payload) { return callWalletApi("applyWithdraw", payload); }
function cancelWithdraw(withdrawId) { return callWalletApi("cancelWithdraw", { withdrawId }); }

module.exports = { getMyWallet, applyWithdraw, cancelWithdraw };
