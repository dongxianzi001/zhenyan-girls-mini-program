const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

let page;
let fail = true;
let navigations = 0;
global.Page = (value) => { page = value; };
global.wx = { showToast() {}, navigateTo() { navigations++; } };
const business = { getMyDashboard: async () => {
  if (fail) throw new Error("unavailable");
  return { rewardSummary: { pendingAmountFen: 123, settledAmountFen: 456 } };
} };
const wallet = { getMyWallet: async () => ({ wallet: { availableBalanceFen: 0 }, rules: { enabled: false } }) };
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/business") return business;
    if (name === "../../services/wallet") return wallet;
    if (name === "../../services/referral") return {};
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/rewards/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(values) { Object.assign(this.data, values); };
async function main() {
  await page.loadSummary();
  assert.strictEqual(page.data.summaryLoading, false);
  assert.ok(page.data.summaryError);
  page.data.summary.canApply = true;
  page.openWithdraw();
  assert.strictEqual(navigations, 0);
  fail = false;
  await page.loadSummary();
  assert.strictEqual(page.data.summaryError, "");
  assert.strictEqual(page.data.summary.pendingYuan, "1.23");
  assert.strictEqual(page.data.summary.settledYuan, "4.56");
  assert.strictEqual(page.data.summary.canApply, false);
  const template = fs.readFileSync(path.join(__dirname, "../../miniprogram/pages/rewards/index.wxml"), "utf8");
  assert.match(template, /wx:if="\{\{summaryLoading\}\}"/);
  assert.match(template, /wx:elif="\{\{summaryError\}\}" bindtap="loadSummary"/);
  assert.match(template, /wx:if="\{\{summary\.withdrawEnabled\}\}"><text>当前可申请结算金额/);
  console.log("Reward summary failure and retry tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
