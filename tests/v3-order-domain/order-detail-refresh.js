const assert = require("assert");
const Module = require("module");
let page, modal;
const requests = [];
const service = {
  getOrderDetail: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
  cancelOrder: async () => ({ order: { status: "CLOSED" } })
};
global.Page = (value) => { page = value; };
global.getApp = () => ({ globalData: {} });
global.wx = { showModal: (options) => { modal = options; }, showToast() {} };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) { return name === "../../services/order" ? service : original.apply(this, arguments); };
  require("../../miniprogram/pages/order-detail/index.js");
} finally { Module.prototype.require = original; }
page.setData = (patch) => Object.assign(page.data, patch);

async function main() {
  page.onLoad({ orderId: "order" });
  page.onShow();
  assert.strictEqual(requests.length, 1);
  requests[0].resolve({ order: { status: "PENDING_PAYMENT" } });
  await new Promise((resolve) => setImmediate(resolve));
  page.onShow();
  assert.strictEqual(requests.length, 2);
  requests[1].resolve({ order: { status: "PAYMENT_REVIEW" } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(page.data.order.status, "PAYMENT_REVIEW");

  page.loadOrder();
  page.cancelOrder();
  modal.success({ confirm: true });
  await new Promise((resolve) => setImmediate(resolve));
  requests[2].resolve({ order: { status: "PENDING_PAYMENT" } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(page.data.order.status, "CLOSED");
  assert.strictEqual(page.data.state, "success");
  console.log("Order detail refreshes on return and ignores stale pre-action results");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
