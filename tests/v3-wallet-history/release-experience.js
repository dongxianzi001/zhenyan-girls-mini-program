const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const Module = require("node:module");
const { resolveCloudEnvironment } = require("../../miniprogram/config/environment");

let environment = resolveCloudEnvironment("develop", undefined, "production-release");
let availableBalanceFen = 0;
const requests = [];
const cloud = { getCloudEnvironment: () => environment, callFunction(options) {
  requests.push(options.name);
  if (environment.environmentName !== "production") throw new Error("正式候选的开发运行不应请求模拟钱包");
  assert.equal(options.name, "walletApi");
  const { action } = options.data;
  if (action === "getMyWallet") {
    return { result: { success: true, data: {
      formalMode: true, wallet: { availableBalanceFen, frozenBalanceFen: 0 },
      rules: { enabled: true, minimumAmountFen: 10000 }, rewardCreditsOnly: options.data.rewardCreditsOnly === true,
      records: [], withdrawals: []
    } } };
  }
  if (action === "listBankCards") {
    return { result: { success: true, data: { cards: [{ id: "fixture-card", revision: 1, bankName: "示例银行", bankCardMasked: "**** 0000" }] } } };
  }
  if (action === "applyWithdraw") {
    assert.deepEqual(options.data, {
      action, amountFen: 10000, bankCardId: "fixture-card", bankCardRevision: 1,
      clientRequestId: "fixture-only"
    });
    return { result: { success: true, data: { status: "PENDING" } } };
  }
  assert.fail(`Unexpected wallet action ${action}`);
} };
const originalRequire = Module.prototype.require;
let services;
try {
  Module.prototype.require = function (request) {
    if (request === "../utils/cloud") return cloud;
    if (request === "./user") return { ensureCurrentUserReady: async () => ({}) };
    return originalRequire.apply(this, arguments);
  };
  services = require("../../miniprogram/services/wallet.js");
} finally {
  Module.prototype.require = originalRequire;
}

function openPage(name) {
  let page;
  const previousPage = global.Page;
  const originalRequire = Module.prototype.require;
  global.Page = (definition) => { page = definition; };
  Module.prototype.require = function (request) {
    if (["../../services/wallet", "../../services/business", "../../services/referral"].includes(request)) return services;
    if (request === "../../utils/cloud") return { getCloudEnvironment: () => environment };
    if (request === "../../config/environment") return { resolveCurrentEnvironment: () => environment };
    return originalRequire.apply(this, arguments);
  };
  try {
    const pagePath = require.resolve(`../../miniprogram/pages/${name}/index.js`);
    delete require.cache[pagePath];
    require(pagePath);
  } finally {
    Module.prototype.require = originalRequire;
    global.Page = previousPage;
  }
  return Object.assign({}, page, {
    data: structuredClone(page.data),
    setData(patch) { Object.assign(this.data, patch); }
  });
}

async function main() {
  global.wx = { getStorageSync: () => undefined };
  const rewards = openPage("rewards");
  await rewards.onLoad();
  await rewards.loadSimulatedDirect();
  assert.equal(rewards.data.releaseExperience, true);
  assert.equal(rewards.data.summaryLoading, false);
  assert.match(rewards.data.summaryError, /正式版查看/);
  assert.deepEqual(rewards.data.list, []);

  const wallet = openPage("wallet");
  await wallet.onShow();
  await wallet.loadSimulations(true);
  await wallet.loadNationalMonth("2026-11");
  assert.equal(wallet.data.releaseExperience, true);
  assert.equal(wallet.data.showSimulations, false);
  assert.deepEqual(wallet.data.records, []);
  assert.deepEqual(wallet.data.withdrawals, []);
  assert.match(wallet.data.error, /正式版查看/);
  const walletTemplate = readFileSync(require.resolve("../../miniprogram/pages/wallet/index.wxml"), "utf8");
  assert.match(walletTemplate, /wx:if="\{\{item\.settlementNo\}\}"[^>]*>申请编号/);
  assert.match(walletTemplate, /wx:if="\{\{!releaseExperience && item\.bankName\}\}"[^>]*>\{\{item\.bankName\}\}/);
  assert.doesNotMatch(walletTemplate, /正式钱包流水/);

  const withdrawal = openPage("withdraw");
  await withdrawal.loadWallet();
  assert.match(withdrawal.data.loadError, /正式版查看/);
  await assert.rejects(services.applyWithdraw({ amountFen: 10000, clientRequestId: "fixture-only" }), { code: "WITHDRAW_DISABLED" });
  assert.deepEqual(requests, []);

  for (const version of ["trial", "release"]) {
    availableBalanceFen = 0;
    environment = resolveCloudEnvironment(version, undefined, "production-release");
    const navigations = [];
    const notices = [];
    global.wx.navigateTo = ({ url }) => navigations.push(url);
    global.wx.showToast = ({ title }) => notices.push(title);
    const formalRewards = openPage("rewards");
    await formalRewards.onLoad();
    assert.equal(formalRewards.data.formalMode, true);
    assert.equal(formalRewards.data.releaseExperience, false);
    assert.equal(formalRewards.data.summary.canApply, false);
    formalRewards.openWithdraw();
    formalRewards.setData({ summaryError: "钱包摘要加载失败" });
    formalRewards.openWithdraw();
    assert.deepEqual(navigations, ["/pages/withdraw/index", "/pages/withdraw/index"]);
    const formalWithdrawal = openPage("withdraw");
    const loadCards = formalWithdrawal.loadBankCards;
    let cardsLoaded;
    formalWithdrawal.loadBankCards = function () { cardsLoaded = loadCards.call(this); };
    await formalWithdrawal.loadWallet();
    await cardsLoaded;
    assert.equal(formalWithdrawal.data.formalMode, true);
    assert.equal(formalWithdrawal.data.rules.canApply, false);
    assert.equal(formalWithdrawal.data.bankReady, true);
    assert.equal(formalWithdrawal.data.bankCards[0].bankCardMasked, "**** 0000");
    formalWithdrawal.showBankCards({ cards: [] });
    formalWithdrawal.inputAmount({ detail: { value: "100.01" } });
    formalWithdrawal.addBankCard();
    assert.equal(formalWithdrawal.data.amountYuan, "100.01");
    formalWithdrawal.closeBankEditor();
    const requestCount = requests.length;
    formalWithdrawal.submit();
    assert.deepEqual(notices, ["当前暂无可提现余额"]);
    assert.equal(requests.length, requestCount);
    availableBalanceFen = 10001;
    await formalWithdrawal.loadWallet();
    await cardsLoaded;
    assert.equal(formalWithdrawal.data.rules.canApply, true);
    const cards = formalWithdrawal.data.bankCards;
    formalWithdrawal.showBankCards({ cards: [] });
    const beforeMissingCard = requests.length;
    formalWithdrawal.submit();
    assert.equal(notices.at(-1), "请选择已保存的银行卡");
    assert.equal(requests.length, beforeMissingCard);
    formalWithdrawal.showBankCards({ cards });
    let confirmation;
    global.wx.showModal = (options) => { confirmation = options; };
    formalWithdrawal.submit();
    assert.equal(confirmation.title, "确认提现申请");
    assert.match(confirmation.content, /¥100\.01/);
    confirmation.success({ confirm: false });
    assert.deepEqual(await services.applyWithdraw({
      amountFen: 10000, bankCardId: "fixture-card", bankCardRevision: 1, clientRequestId: "fixture-only"
    }), { status: "PENDING" });
  }
  assert.deepEqual(requests, Array(14).fill("walletApi"));
  console.log("Formal trial and release keep withdrawal navigation available at zero balance and reject ineligible submission");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
