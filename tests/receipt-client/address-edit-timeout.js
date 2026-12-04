const assert = require("assert");
const Module = require("module");
let page, expire, resolveFirst, calls = 0;
const service = {
  getAddress() {
    calls++;
    return calls === 1 ? new Promise((resolve) => { resolveFirst = resolve; })
      : Promise.resolve({ address: { receiverName: "new" } });
  }
};
global.Page = (value) => { page = value; };
global.wx = {};
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    return name === "../../services/address" ? service : originalRequire.apply(this, arguments);
  };
  require("../../miniprogram/pages/address-edit/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (values) { Object.assign(this.data, values); };
page.data.addressId = "test-address";
page.data.editing = true;

(async () => {
  const originalTimeout = global.setTimeout;
  global.setTimeout = (fn) => { expire = fn; return 0; };
  try {
    const first = page.loadAddress();
    assert.strictEqual(page.data.loading, true);
    expire();
    await first;
    assert.strictEqual(page.data.loading, false);
    assert.strictEqual(page.data.addressLoaded, false);
    assert.ok(page.data.loadError);
    await page.loadAddress();
    assert.strictEqual(page.data.form.receiverName, "new");
    assert.strictEqual(page.data.addressLoaded, true);
    resolveFirst({ address: { receiverName: "stale" } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(page.data.form.receiverName, "new");
  } finally { global.setTimeout = originalTimeout; }
  console.log("Address edit read timeout and retry passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
