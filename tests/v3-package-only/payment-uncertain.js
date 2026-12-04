const assert = require("assert");
const fs = require("fs");
const Module = require("module");
let page;
const messages = [];
const redirects = [];
global.Page = (value) => { page = value; };
global.wx = { showToast: (value) => messages.push(value.title), redirectTo: (value) => redirects.push(value.url) };
global.getApp = () => ({ globalData: {} });
let failure, pending = false, resolveLate;
const sent = [];
const order = { submitPaymentDeclaration: (declaration) => { sent.push({ ...declaration }); return pending ? new Promise((resolve) => { resolveLate = resolve; }) : Promise.reject(failure); } };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/order") return order;
    if (name === "../../utils/timeout") return { withTimeout: (request) => original.call(this, name).withTimeout(request, 5) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/payment/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (values) { Object.assign(this.data, values); };
page.orderId = "order-1";
Object.assign(page.data, { payerName: "测试", thirdPartyTransactionNo: "TEST_TX_1", paymentDate: "2026-11-08", paymentTime: "10:00" });

async function main() {
  const markup = fs.readFileSync(require.resolve("../../miniprogram/pages/payment/index.wxml"), "utf8");
  assert.match(markup, /wx:elif="{{declarationUncertain}}"[^\n]+\n\s*<view wx:elif="{{paymentConfig\.declarationOnly}}"[^\n]+\n\s*<view wx:elif="{{paymentConfig\.testOnly === false}}"/);
  assert.match(markup, /declarationUncertain \? '重试原申报'/);
  failure = Object.assign(new Error("网络断开"), { orderStage: "CALL_FUNCTION_FAILED" });
  page.submitDeclaration();
  await new Promise(setImmediate);
  assert.strictEqual(page.data.declarationUncertain, true);
  assert.strictEqual(page.data.submitting, false);
  assert.ok(messages.includes("请查看订单核对申报状态"));
  page.openOrder();
  assert.strictEqual(redirects[0], "/pages/order-detail/index?orderId=order-1");
  page.data.thirdPartyTransactionNo = "TEST_TX_DIFFERENT";
  page.data.payerName = "其他人";
  page.submitDeclaration();
  await new Promise(setImmediate);
  assert.deepStrictEqual(sent[1], sent[0]);
  failure = Object.assign(new Error("交易号已被使用"), { code: "THIRD_PARTY_TRANSACTION_CONFLICT" });
  page.submitDeclaration();
  await new Promise(setImmediate);
  assert.deepStrictEqual(sent[2], sent[0]);
  assert.strictEqual(page.data.declarationUncertain, false);
  assert.ok(messages.includes("交易号已被使用"));
  pending = true;
  page.submitDeclaration();
  assert.strictEqual(sent[3].thirdPartyTransactionNo, "TEST_TX_DIFFERENT");
  assert.strictEqual(sent[3].payerName, "其他人");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.strictEqual(page.data.submitting, false);
  assert.strictEqual(page.data.declarationUncertain, true);
  resolveLate({});
  await new Promise(setImmediate);
  assert.strictEqual(page.data.submitted, false);
  console.log("Payment declaration uncertainty is shown and order can be checked");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
