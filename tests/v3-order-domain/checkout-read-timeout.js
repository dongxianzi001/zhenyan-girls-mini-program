const assert = require("assert");
const Module = require("module");
let definition, productResolve, addressResolve, productCalls = 0, addressCalls = 0;
const product = { validateCheckout() {
  productCalls += 1;
  return productCalls === 1 ? new Promise((resolve) => { productResolve = resolve; })
    : Promise.resolve({ items: [{ productId: "new" }], totalQuantity: 1, goodsAmountFen: 100, goodsAmountYuan: "1.00" });
} };
const address = { getSelectedAddressId: () => "address", getAddress() {
  addressCalls += 1;
  return addressCalls === 1 ? new Promise((resolve) => { addressResolve = resolve; })
    : Promise.resolve({ address: { _id: "address" } });
} };
global.Page = (page) => { definition = page; };
global.wx = { showToast() {} };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/product") return product;
    if (name === "../../services/address") return address;
    if (name === "../../services/checkout") return { getCheckout: () => ({ mode: "buyNow", items: [], clientRequestId: "request" }) };
    if (name === "../../utils/timeout") return { withTimeout: (request) => original.call(this, name).withTimeout(request, 5) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/order-confirm/index.js");
} finally { Module.prototype.require = original; }
const page = { ...definition, data: structuredClone(definition.data), mode: "buyNow" };
page.setData = (update) => Object.assign(page.data, update);
(async () => {
  await Promise.all([page.loadCheckout(), page.loadAddress()]);
  assert.strictEqual(page.data.state, "error");
  assert.match(page.data.message, /超时/);
  assert.strictEqual(page.data.addressLoading, false);
  assert.ok(page.data.addressError);
  await Promise.all([page.loadCheckout(), page.loadAddress()]);
  assert.strictEqual(page.data.state, "success");
  assert.strictEqual(page.data.selectedAddress._id, "address");
  productResolve({ items: [{ productId: "stale" }], totalQuantity: 1, goodsAmountFen: 200 });
  addressResolve({ address: { _id: "stale" } });
  await new Promise(setImmediate);
  assert.strictEqual(page.data.items[0].productId, "new");
  assert.strictEqual(page.data.selectedAddress._id, "address");
  console.log("Checkout reads recover from timeout and ignore late responses");
})().catch((error) => { console.error(error); process.exitCode = 1; });
