const assert = require("assert");
const Module = require("module");
let page;
global.Page = (value) => { page = value; };
const referral = { getMyV3Growth: async () => ({ identityLevel: "MEMBER", lifetimePerformanceFen: 995000, directCount: 2, processedQualifiedDirectCount: 1 }) };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) { return name === "../../services/referral" ? referral : original.apply(this, arguments); };
  require("../../miniprogram/pages/growth-center/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (values) { Object.assign(this.data, values); };
page.loadData().then(() => {
  assert.strictEqual(page.data.identityText, "普通会员");
  assert.strictEqual(page.data.lifetimeYuan, "9950.00");
  assert.strictEqual(page.data.directCount, 2);
  assert.strictEqual(page.data.qualifiedDirectCount, 1);
  assert.ok(page.data.next.requirements.includes("且"));
  console.log("V3 growth page tests passed");
}).catch((error) => { console.error(error); process.exitCode = 1; });
