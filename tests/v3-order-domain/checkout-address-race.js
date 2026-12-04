const assert = require("assert");
const Module = require("module");
let page, selected = "old", writes = 0, cleared = 0;
const pending = [];
const address = {
  getSelectedAddressId: () => selected,
  getAddress: (id) => new Promise((resolve, reject) => pending.push({ id, resolve, reject })),
  getAddresses: () => Promise.resolve({ list: [{ _id: "default", isDefault: true }] }),
  clearSelectedAddress: () => { cleared += 1; selected = ""; }
};
global.Page = (definition) => { page = definition; };
global.wx = { showToast() {} };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/address") return address;
    if (name === "../../services/order") return { createOrder() { writes += 1; return Promise.resolve({ order: { _id: "o" } }); } };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/order-confirm/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (data) { Object.assign(this.data, data); };

async function main() {
  page.checkout = { items: [], mode: "buyNow" };
  page.data.state = "success";
  const old = page.loadAddress();
  selected = "new";
  const latest = page.loadAddress();
  page.submitOrder();
  assert.strictEqual(writes, 0);
  pending[1].resolve({ address: { _id: "new" } });
  await latest;
  pending[0].reject(new Error("old request failed"));
  await old;
  assert.strictEqual(page.data.selectedAddress._id, "new");
  assert.strictEqual(cleared, 0);
  const failure = page.loadAddress();
  pending[2].reject(new Error("network"));
  await failure;
  assert.strictEqual(page.data.selectedAddress, null);
  assert.ok(page.data.addressError);
  assert.strictEqual(cleared, 0);
  page.submitOrder();
  assert.strictEqual(writes, 0);
  const retry = page.loadAddress();
  pending[3].resolve({ address: { _id: "new" } });
  await retry;
  assert.strictEqual(page.data.selectedAddress._id, "new");
  assert.strictEqual(page.data.addressError, "");
  const missing = page.loadAddress();
  pending[4].reject(Object.assign(new Error("missing"), { code: "ADDRESS_NOT_FOUND" }));
  await missing;
  assert.strictEqual(cleared, 1);
  assert.strictEqual(page.data.selectedAddress, null);
  assert.match(page.data.addressError, /重新选择/);
  page.submitOrder(); assert.strictEqual(writes, 0);
  selected = "old-missing";
  const stale = page.loadAddress();
  selected = "newer";
  const current = page.loadAddress();
  pending[5].reject(Object.assign(new Error("missing"), { code: "ADDRESS_NOT_FOUND" }));
  await stale;
  assert.strictEqual(selected, "newer"); assert.strictEqual(cleared, 1);
  pending[6].resolve({ address: { _id: "newer" } }); await current;
  assert.strictEqual(page.data.selectedAddress._id, "newer");
  console.log("Checkout keeps the latest selected address and blocks on load failure");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
