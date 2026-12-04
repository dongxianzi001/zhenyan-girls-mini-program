const assert = require("assert");
const Module = require("module");
let page, resolveQr, calls = 0, timer, toast = "", preview = "";
const app = { globalData: {} };
global.getApp = () => app;
global.Page = (value) => { page = value; };
global.wx = { showToast: (value) => { toast = value.title; }, previewImage: (value) => { preview = value.urls[0]; } };
const originalTimeout = global.setTimeout, originalClear = global.clearTimeout;
global.setTimeout = (fn) => { timer = fn; return 1; };
global.clearTimeout = () => {};
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/referral") return { getMyInviteQrCode: () => { calls++; return new Promise((resolve) => { resolveQr = resolve; }); } };
    if (name === "../../services/user") return {};
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/referral/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(values) { Object.assign(this.data, values); };
(async () => {
  const first = page.loadInviteQrCode();
  await Promise.resolve();
  assert.strictEqual(calls, 1);
  timer(); await first;
  assert.strictEqual(page.data.qrLoading, false);
  assert.match(toast, /超时/);
  const retry = page.loadInviteQrCode();
  await Promise.resolve();
  assert.strictEqual(calls, 1);
  resolveQr({ fileID: "cloud://test/qr" }); await retry;
  assert.strictEqual(preview, "cloud://test/qr");
  assert.strictEqual(page.data.qrLoading, false);
  assert.strictEqual(app.globalData.v3InviteQrRequest, null);
  console.log("Referral QR timeout reuses pending request and recovers");
})().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  global.setTimeout = originalTimeout; global.clearTimeout = originalClear;
});
