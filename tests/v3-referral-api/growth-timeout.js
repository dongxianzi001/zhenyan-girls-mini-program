const assert = require("assert");
const Module = require("module");
let page, shouldTimeout = true;
global.Page = (value) => { page = value; };
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/referral") return { getMyV3Growth: async () => ({ identityLevel: "MEMBER", lifetimePerformanceFen: 0, directCount: 0, processedQualifiedDirectCount: 0 }) };
    if (name === "../../utils/timeout") return { withTimeout: (request, ms) => {
      assert.strictEqual(ms, 12000);
      return shouldTimeout ? Promise.reject(new Error("请求超时，请重试")) : request;
    } };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/growth-center/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(patch) { Object.assign(this.data, patch); };
(async () => {
  await page.loadData();
  assert.strictEqual(page.data.loading, false);
  assert.match(page.data.error, /超时/);
  shouldTimeout = false;
  await page.retry();
  assert.strictEqual(page.data.error, "");
  assert.strictEqual(page.data.identityText, "普通会员");
  console.log("V3 growth page recovers from a timed out read");
})().catch((error) => { console.error(error); process.exitCode = 1; });
