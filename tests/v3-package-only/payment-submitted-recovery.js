const assert = require("assert");
const Module = require("module");
let page, submits = 0, redirects = 0, scheduled, paymentInfo, environment, submittedDeclaration;
global.Page = (value) => { page = value; };
global.getApp = () => ({ globalData: {} });
global.setTimeout = (fn) => { scheduled = fn; };
global.wx = { showToast() {}, redirectTo: ({ fail }) => { redirects += 1; if (redirects === 1) fail(); } };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/order") return {
      submitPaymentDeclaration: async (declaration) => { submits += 1; submittedDeclaration = declaration; },
      getPaymentInfo: () => paymentInfo()
    };
    if (name === "../../utils/cloud") return { getCloudEnvironment: () => environment };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/payment/index.js");
} finally { Module.prototype.require = original; }
page.setData = (patch) => Object.assign(page.data, patch);
page.orderId = "order1";
page.data.payerName = "测试";
page.data.thirdPartyTransactionNo = "TEST_TX_001";
page.data.paymentDate = "2026-11-06";
page.data.paymentTime = "10:00";
async function main() {
  paymentInfo = async () => ({ paymentConfig: { testOnly: false, fundDomain: "FORMAL",
    qrCodeImage: "cloud://cloud1-d0gg4j781065160fc.fixture/payment/qr.png" }, order: { status: "PENDING_PAYMENT", fundDomain: "FORMAL", isTestData: false } });
  page.loadPaymentInfo();
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(page.data.state, "error");
  assert.strictEqual(page.data.paymentConfig, null);
  const declarationOnly = { testOnly: false, fundDomain: "FORMAL", declarationOnly: true };
  const formalOrder = { status: "PENDING_PAYMENT", fundDomain: "FORMAL", isTestData: false };
  paymentInfo = async () => ({ paymentConfig: declarationOnly, order: formalOrder });
  page.loadPaymentInfo();
  await new Promise(setImmediate);
  assert.strictEqual(page.data.state, "error");
  environment = { valid: true, environmentName: "production", envId: "cloud1-d0gg4j781065160fc" };
  page.loadPaymentInfo();
  await new Promise(setImmediate);
  assert.strictEqual(page.data.state, "success");
  assert.strictEqual(page.data.paymentConfig.declarationOnly, true);
  assert.strictEqual(page.data.submitted, false);
  page.submitDeclaration();
  await new Promise(setImmediate);
  assert.strictEqual(submits, 0, "Cannot send a simulated transaction number from the formal declaration page");
  page.data.thirdPartyTransactionNo = "FORMAL_FIXTURE_001";
  page.submitDeclaration();
  await new Promise(setImmediate);
  assert.strictEqual(submits, 1);
  assert.strictEqual(submittedDeclaration.thirdPartyTransactionNo, "FORMAL_FIXTURE_001");
  assert.strictEqual(page.data.submitted, true);
  submits = 0;
  page.data.thirdPartyTransactionNo = "TEST_TX_001";
  paymentInfo = async () => ({ paymentConfig: { ...declarationOnly, qrCodeImage: "unexpected" }, order: formalOrder });
  page.loadPaymentInfo();
  await new Promise(setImmediate);
  assert.strictEqual(page.data.state, "error");
  paymentInfo = async () => ({ paymentConfig: { testOnly: true }, order: { status: "PAYMENT_REVIEW" } });
  page.loadPaymentInfo();
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(page.data.state, "error", "Formal runtime must reject TEST payment info");
  assert.strictEqual(page.data.paymentConfig, null);
  environment = { valid: true, environmentName: "test", envId: "zhenyan-test-d2grtc0azb3718b06" };
  page.loadPaymentInfo();
  await new Promise(setImmediate);
  assert.strictEqual(page.data.state, "success");
  assert.strictEqual(page.data.submitted, true);
  page.data.submitted = false;
  page.submitDeclaration();
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(page.data.submitted, true);
  scheduled();
  page.submitDeclaration();
  assert.strictEqual(submits, 1);
  assert.strictEqual(redirects, 2);
  console.log("Submitted payment declaration can reopen the order without resubmission");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
