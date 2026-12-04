const assert = require("assert");
const Module = require("module");
let page, rejectMutation, modal, calls = 0, refreshes = 0;
const service = {
  setDefaultAddress() { calls++; return new Promise((resolve, reject) => { rejectMutation = reject; }); },
  deleteAddress() { calls++; return new Promise((resolve, reject) => { rejectMutation = reject; }); },
  getAddresses() { refreshes++; return Promise.resolve({ list: [{ _id: "current", isDefault: true }] }); }
};
global.Page = (value) => { page = value; };
global.wx = { showToast() {}, showModal(value) { modal = value; } };
const original = Module.prototype.require;
try { Module.prototype.require = function (name) { return name === "../../services/address" ? service : original.apply(this, arguments); }; require("../../miniprogram/pages/address-list/index.js"); }
finally { Module.prototype.require = original; }
page.setData = function (value) { Object.assign(this.data, value); };
const event = { currentTarget: { dataset: { id: "current" } } };
async function main() {
  const pending = page.setDefault(event);
  page.setDefault(event); page.deleteAddress(event);
  assert.strictEqual(calls, 1); assert.strictEqual(page.data.actionPending, true);
  rejectMutation(new Error("response lost")); await pending;
  assert.strictEqual(refreshes, 1); assert.strictEqual(page.data.actionPending, false);
  assert.strictEqual(page.data.addresses[0]._id, "current");
  page.deleteAddress(event); page.deleteAddress(event);
  assert.strictEqual(page.data.actionPending, true); assert.strictEqual(calls, 1);
  modal.success({ confirm: false }); assert.strictEqual(page.data.actionPending, false);
  page.deleteAddress(event); modal.success({ confirm: true }); assert.strictEqual(calls, 2);
  rejectMutation(new Error("response lost")); await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(refreshes, 2); assert.strictEqual(page.data.actionPending, false);
  page.deleteAddress(event); modal.fail(); assert.strictEqual(page.data.actionPending, false);
  console.log("Address operations prevent overlap and refresh uncertain results");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
