const assert = require("assert");
const Module = require("module");
let definition, resolveLate, sent;
const storage = {}, dialogs = [];
global.wx = {
  setStorageSync: (key, value) => { storage[key] = structuredClone(value); },
  getStorageSync: (key) => structuredClone(storage[key]),
  removeStorageSync: (key) => { delete storage[key]; },
  showToast() {}, showModal: (options) => dialogs.push(options), redirectTo() {}
};
global.Page = (value) => { definition = value; };
const checkout = require("../../miniprogram/services/checkout");
checkout.saveCheckout("buyNow", [{ productId: "p", quantity: 1 }]);
const mocks = {
  "../../services/product": { validateCheckout: async () => ({ items: [], totalQuantity: 1, goodsAmountFen: 45000, goodsAmountYuan: "450.00" }) },
  "../../services/order": { createOrder: (params) => { sent = params; return new Promise((resolve) => { resolveLate = resolve; }); } }
};
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../utils/timeout") return { withTimeout: (request) => original.call(this, name).withTimeout(request, 5) };
    return mocks[name] || original.apply(this, arguments);
  };
  require("../../miniprogram/pages/order-confirm/index");
} finally { Module.prototype.require = original; }
const page = { ...definition, data: structuredClone(definition.data), mode: "buyNow" };
page.setData = (value) => Object.assign(page.data, value);

(async () => {
  page.loadCheckout();
  await new Promise(setImmediate);
  page.data.selectedAddress = { _id: "address" };
  page.submitOrder();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.strictEqual(page.data.submitLoading, false);
  assert.strictEqual(page.data.pendingLookup, true);
  assert.strictEqual(checkout.getCheckout().pending, true);
  assert.strictEqual(checkout.getCheckout().clientRequestId, sent.clientRequestId);
  assert.strictEqual(dialogs[0].title, "订单状态待确认");
  resolveLate({ order: { _id: "late-order" } });
  await new Promise(setImmediate);
  assert.strictEqual(page.data.createdOrderId, "");
  assert.strictEqual(checkout.getCheckout().pending, true);
  console.log("Checkout timeout retains recoverable request and ignores late response");
})().catch((error) => { console.error(error); process.exitCode = 1; });
