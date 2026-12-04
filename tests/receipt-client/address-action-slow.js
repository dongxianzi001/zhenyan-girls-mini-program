const assert = require("assert");
const Module = require("module");
let page, resolveMutation, warningTimer, calls = 0;
const service = {
  setDefaultAddress() { calls++; return new Promise((resolve) => { resolveMutation = resolve; }); },
  getAddresses() { return Promise.resolve({ list: [] }); }
};
global.Page = (value) => { page = value; };
global.wx = { showToast() {} };
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) { return name === "../../services/address" ? service : originalRequire.apply(this, arguments); };
  require("../../miniprogram/pages/address-list/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (patch) { Object.assign(this.data, patch); };
async function main() {
  const realSetTimeout = global.setTimeout;
  global.setTimeout = (callback, ms) => { if (!warningTimer) warningTimer = callback; return realSetTimeout(callback, ms); };
  try {
    const event = { currentTarget: { dataset: { id: "address" } } };
    const pending = page.setDefault(event);
    warningTimer();
    assert.strictEqual(page.data.actionSlow, true);
    assert.strictEqual(page.data.actionPending, true);
    page.setDefault(event);
    assert.strictEqual(calls, 1);
    resolveMutation();
    await pending;
    assert.strictEqual(page.data.actionPending, false);
    assert.strictEqual(page.data.actionSlow, false);
  } finally { global.setTimeout = realSetTimeout; }
  console.log("Slow address action warns while preserving the operation lock");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
