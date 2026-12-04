const cloud = require("../utils/cloud");
const userService = require("./user");
const { isReleaseExperience } = require("../utils/withdrawal");

function callWalletApi(action, data, name = "walletApi") {
  return userService.ensureCurrentUserReady().then(() => cloud.callFunction({ name, data: { ...data, action } })).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(result.message || "奖励结算服务暂时不可用");
      error.code = result.code || "INTERNAL_ERROR";
      throw error;
    }
    return result.data;
  });
}

function isFormalRuntime() {
  const environment = cloud.getCloudEnvironment();
  return environment?.valid === true && environment.environmentName === "production";
}

function checkWalletDomain(data, formal) {
  const matchingMode = formal
    ? data?.formalMode === true && data.experienceMode !== true && data.isTestData !== true && data.fundDomain !== "TEST_SIMULATION"
    : data?.formalMode === undefined || data.formalMode === false;
  if (!data || !matchingMode) {
    throw Object.assign(new Error("结算服务返回范围不一致，请稍后重试或联系商家"), { code: "WALLET_DOMAIN_MISMATCH" });
  }
  return data;
}

function getMyWallet(options) {
  if (isReleaseExperience(cloud.getCloudEnvironment())) {
    return Promise.reject(Object.assign(new Error("奖励与提现记录可在正式版查看"), { code: "FORMAL_WALLET_UNAVAILABLE" }));
  }
  const formal = isFormalRuntime();
  return callWalletApi("getMyWallet", options).then((data) => checkWalletDomain(data, formal));
}
function getMyHistoricalWallet(options) {
  return callWalletApi("getMyHistoricalWallet", options).then((data) => checkWalletDomain(data, false));
}
function getMySimulatedRewards(options) { return callWalletApi("getMySimulatedRewards", options); }
function getMySimulatedPeerRewards(options) { return callWalletApi("getMySimulatedPeerRewards", options); }
function getMySimulatedNationalReward(month) { return callWalletApi("getMySimulatedNationalReward", { month }); }
function applyWithdraw(payload) {
  if (!isFormalRuntime()) {
    return Promise.reject(Object.assign(new Error("结算申请暂未开放"), { code: "WITHDRAW_DISABLED" }));
  }
  return callWalletApi("applyWithdraw", payload);
}
function cancelWithdraw(withdrawId) { return callWalletApi("cancelWithdraw", { withdrawId }); }

function bankCards(action, input) {
  if (!isFormalRuntime()) return Promise.reject(new Error("银行卡管理可在正式版使用"));
  return callWalletApi(action, input);
}

module.exports = { getMyWallet, getMyHistoricalWallet, getMySimulatedRewards, getMySimulatedPeerRewards, getMySimulatedNationalReward, applyWithdraw, cancelWithdraw,
  listBankCards: () => bankCards("listBankCards"),
  saveBankCard: (input) => bankCards("saveBankCard", input),
  removeBankCard: (input) => bankCards("removeBankCard", input)
};
