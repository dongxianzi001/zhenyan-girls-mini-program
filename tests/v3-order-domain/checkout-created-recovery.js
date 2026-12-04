const assert = require("assert");
const Module = require("module");
let page, creates = 0, redirects = 0, toast = "";
global.Page = (value) => { page = value; };
global.wx = {
  showToast: ({ title }) => { toast = title; },
  redirectTo: ({ url, fail }) => { redirects += 1; assert.strictEqual(url, "/pages/order-detail/index?orderId=order%201"); if (redirects === 1) fail(); }
};
const mocks = {
  "../../services/order": { createOrder: async () => { creates += 1; return { order: { _id: "order 1" } }; } },
  "../../services/cart": { removeItems: () => { throw new Error("storage failure"); } },
  "../../services/product": {},
  "../../services/checkout": { clearCheckout() {}, setCheckoutPending() {} },
  "../../services/address": { clearSelectedAddress() {} }
};
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) { return mocks[name] || original.apply(this, arguments); };
  require("../../miniprogram/pages/order-confirm/index.js");
} finally { Module.prototype.require = original; }
page.setData = (patch) => Object.assign(page.data, patch);

async function main() {
  page.checkout = { mode: "cart", items: [{ productId: "p", quantity: 1 }] };
  page.data.state = "success";
  page.data.selectedAddress = { _id: "address" };
  page.submitOrder();
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(creates, 1);
  assert.strictEqual(page.data.createdOrderId, "order 1");
  assert.match(toast, /订单已创建/);
  page.data.addressError = "offline";
  page.submitOrder();
  assert.strictEqual(creates, 1);
  assert.strictEqual(redirects, 2);
  page.data.createdOrderId = "";
  page.data.addressError = "";
  page.data.goodsAmountFen = 45000;
  let received;
  mocks["../../services/order"].createOrder = async (data) => { received = data; throw Object.assign(new Error("price changed"), { code: "ORDER_PRICE_CHANGED" }); };
  mocks["../../services/checkout"].getCheckout = () => page.checkout;
  mocks["../../services/product"].validateCheckout = async () => ({ items: [], totalQuantity: 1, goodsAmountFen: 50000, goodsAmountYuan: "500.00" });
  page.submitOrder();
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(received.expectedGoodsAmountFen, 45000);
  assert.strictEqual(page.data.goodsAmountFen, 50000);
  assert.strictEqual(page.data.createdOrderId, "");
  assert.match(toast, /价格已变化/);
  const pending = [];
  mocks["../../services/product"].validateCheckout = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
  page.loadCheckout(); page.loadCheckout();
  pending[1].resolve({ items: [], totalQuantity: 1, goodsAmountFen: 60000, goodsAmountYuan: "600.00" });
  await new Promise((resolve) => setImmediate(resolve));
  pending[0].reject(Object.assign(new Error("old error"), { code: "PRODUCT_DISABLED" }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(page.data.goodsAmountFen, 60000);
  assert.strictEqual(page.data.state, "success");
  page.loadCheckout(); page.loadCheckout();
  pending[3].reject(Object.assign(new Error("new error"), { code: "PRODUCT_DISABLED" }));
  await new Promise((resolve) => setImmediate(resolve));
  pending[2].resolve({ items: [], totalQuantity: 1, goodsAmountFen: 45000, goodsAmountYuan: "450.00" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(page.data.state, "error");
  assert.match(page.data.message, /已下架/);
  console.log("Order recovery and price-change confirmation tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
