const assert = require("assert");
const Module = require("module");

let page;
const requests = [];
const service = {
  getAddresses() {
    return new Promise((resolve, reject) => requests.push({ resolve, reject }));
  },
  setDefaultAddress() { return Promise.resolve(); }
};
global.Page = (definition) => { page = definition; };
global.wx = { showToast() {} };
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    return name === "../../services/address" ? service : originalRequire.apply(this, arguments);
  };
  require("../../miniprogram/pages/address-list/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (data) { Object.assign(this.data, data); };

async function main() {
  const oldRequest = page.loadAddresses();
  const newRequest = page.loadAddresses();
  requests[1].resolve({ list: [{ _id: "new" }] });
  await newRequest;
  requests[0].resolve({ list: [{ _id: "old" }] });
  await oldRequest;
  assert.strictEqual(page.data.addresses[0]._id, "new");

  const failedRefresh = page.loadAddresses();
  requests[2].reject(new Error("offline"));
  await failedRefresh;
  assert.strictEqual(page.data.addresses[0]._id, "new");
  assert.ok(page.data.error);
  const retry = page.loadAddresses();
  requests[3].resolve({ list: [{ _id: "updated" }] });
  await retry;
  assert.strictEqual(page.data.error, "");
  assert.strictEqual(page.data.addresses[0]._id, "updated");
  console.log("Address list ignores stale responses and permits refresh retry");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
