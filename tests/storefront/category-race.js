const assert = require("assert");
const Module = require("module");
const { withTimeout } = require("../../miniprogram/utils/timeout");
let page;
const pending = [];
const service = {
  DEFAULT_STOREFRONT_CONFIG: { storefrontMode: "PACKAGE_ONLY" },
  getStorefrontConfig: async () => ({ storefrontMode: "PACKAGE_ONLY" }),
  getCategories: () => new Promise(() => {}),
  getProducts(query) { return new Promise((resolve, reject) => pending.push({ query, resolve, reject })); }
};
global.Page = (definition) => { page = definition; };
global.getApp = () => ({ globalData: {} });
global.wx = { getStorageSync: () => "" };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/product") return service;
    if (name === "../../utils/timeout") return { withTimeout: (promise) => withTimeout(promise, 10) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/category/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (data, callback) { Object.assign(this.data, data); if (callback) callback(); };

async function main() {
  const first = page.loadProducts(true);
  page.selectCategory({ currentTarget: { dataset: { id: "PACKAGE" } } });
  assert.strictEqual(pending.length, 2);
  assert.strictEqual(pending[1].query.productType, "PACKAGE");
  pending[1].resolve({ list: [{ _id: "new" }], page: 1, hasMore: true });
  await page.productPromise;
  pending[0].resolve({ list: [{ _id: "old" }], page: 1, hasMore: false });
  await first;
  assert.deepStrictEqual(page.data.products.map((item) => item._id), ["new"]);
  const failure = page.loadProducts(true);
  pending[2].reject(new Error("网络错误"));
  await failure;
  assert.strictEqual(page.data.products.length, 0);
  assert.strictEqual(page.data.errorMessage, "网络错误");
  const refresh = page.refreshStore();
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.strictEqual(pending.length, 4, "category timeout must not block products");
  pending[3].resolve({ list: [{ _id: "recovered" }], page: 1, hasMore: false });
  await refresh;
  assert.deepStrictEqual(page.data.products.map((item) => item._id), ["recovered"]);
  await page.loadProducts(true);
  assert.strictEqual(page.data.initialLoading, false);
  assert.match(page.data.errorMessage, /超时/);
  console.log("Store filters ignore stale product responses and show failures");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
