const assert = require("assert");
const Module = require("module");
let page, fetchCount = 0, writes = 0, scheduled, backs = 0;
const service = {
  getAddress() {
    fetchCount += 1;
    return fetchCount === 1 ? Promise.reject(new Error("网络故障")) : Promise.resolve({ address: { receiverName: "原收货人", isDefault: true } });
  },
  updateAddress() { writes += 1; return Promise.resolve(); },
  createAddress() { writes += 1; return Promise.resolve(); }
};
global.Page = (definition) => { page = definition; };
global.wx = { setNavigationBarTitle() {}, showToast() {}, navigateBack(options) { backs += 1; if (options && options.fail) options.fail(); } };
global.setTimeout = (fn) => { scheduled = fn; };
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    return name === "../../services/address" ? service : originalRequire.apply(this, arguments);
  };
  require("../../miniprogram/pages/address-edit/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (data) { Object.assign(this.data, data); };

async function main() {
  await page.onLoad({ id: "address-1" });
  assert.strictEqual(page.data.loadError, "网络故障");
  page.saveAddress();
  assert.strictEqual(writes, 0);
  await page.loadAddress();
  assert.strictEqual(page.data.form.receiverName, "原收货人");
  page.saveAddress();
  await Promise.resolve();
  page.saveAddress();
  assert.strictEqual(writes, 1);
  assert.strictEqual(page.data.saving, true);
  assert.strictEqual(typeof scheduled, "function");
  scheduled();
  assert.strictEqual(page.data.saving, false);
  page.saveAddress();
  assert.strictEqual(backs, 2);
  assert.strictEqual(writes, 1);
  console.log("Address edit retries loading and prevents duplicate saves");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
