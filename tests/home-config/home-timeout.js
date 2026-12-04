const assert = require("assert"), Module = require("module");
let page, pending = true, calls = 0, recoverAfterFirst = false;
const products = { DEFAULT_STOREFRONT_CONFIG: { storefrontMode: "PACKAGE_ONLY" }, getStorefrontConfig: async () => ({ storefrontMode: "PACKAGE_ONLY" }),
  getProducts: () => { calls += 1; return pending && !(recoverAfterFirst && calls === 2) ? new Promise(() => {}) : Promise.resolve({ list: [{ _id: "P", recommended: true }] }); } };
const config = { DEFAULT_HOME_CONFIG: { quickEntries: [] }, getHomeConfig: async () => ({ quickEntries: [], featuredPackages: [] }) };
global.Page = (value) => { page = value; }; global.getApp = () => ({ globalData: {} });
const original = Module.prototype.require;
try { Module.prototype.require = function(name) {
  if (name === "../../services/product") return products;
  if (name === "../../services/home-config") return config;
  if (name === "../../utils/timeout") return { withTimeout: (promise) => require("../../miniprogram/utils/timeout").withTimeout(promise, 5) };
  return original.apply(this, arguments);
}; require("../../miniprogram/pages/home/index.js"); } finally { Module.prototype.require = original; }
page.setData = function(data) { Object.assign(this.data, data); };
(async () => {
 await page.loadHomeData(); assert.strictEqual(calls, 2); assert.strictEqual(page.data.initialLoading, false); assert.match(page.data.errorMessage, /超时/); assert.strictEqual(page.homeLoadPromise, null);
 calls = 0; recoverAfterFirst = true; await page.loadHomeData(); assert.strictEqual(calls, 2); assert.strictEqual(page.data.errorMessage, ""); assert.strictEqual(page.data.plans[0]._id, "P");
 pending = false; await page.loadHomeData(); assert.strictEqual(page.data.errorMessage, ""); assert.strictEqual(page.data.plans[0]._id, "P");
 console.log("Homepage timeout releases loading and retry restores products");
})().catch(e => { console.error(e); process.exitCode = 1; });
