const assert = require("assert");
const Module = require("module");
let page, expire, resolveFirst, calls = 0;
const service = { getAddresses: () => ++calls === 1 ? new Promise((resolve) => { resolveFirst = resolve; }) : Promise.resolve({ list: [{ _id: "new" }] }) };
global.Page = (value) => { page = value; };
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) { return name === "../../services/address" ? service : originalRequire.apply(this, arguments); };
  require("../../miniprogram/pages/address-list/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (values) { Object.assign(this.data, values); };
(async () => {
  const originalTimeout = global.setTimeout;
  global.setTimeout = (fn) => { expire = fn; return 0; };
  try {
    const first = page.loadAddresses(); expire(); await first;
    assert.strictEqual(page.data.loading, false); assert.ok(page.data.error);
    await page.loadAddresses(); assert.strictEqual(page.data.addresses[0]._id, "new");
    resolveFirst({ list: [{ _id: "stale" }] }); await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(page.data.addresses[0]._id, "new");
  } finally { global.setTimeout = originalTimeout; }
  console.log("Address list timeout and retry passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
