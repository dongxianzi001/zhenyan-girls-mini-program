const assert = require("assert");
const Module = require("module");

let page;
const requests = [];
const orderService = {
  getMyOrders(params) {
    return new Promise((resolve, reject) => requests.push({ params, resolve, reject }));
  }
};
global.Page = (definition) => { page = definition; };
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    return name === "../../services/order" ? orderService : originalRequire.apply(this, arguments);
  };
  require("../../miniprogram/pages/order-list/index.js");
} finally {
  Module.prototype.require = originalRequire;
}
page.setData = function (data) { Object.assign(this.data, data); };

async function main() {
  const first = page.loadOrders(true);
  page.selectTab({ currentTarget: { dataset: { status: "SHIPPED" } } });
  assert.strictEqual(requests.length, 2);
  assert.strictEqual(requests[1].params.status, "SHIPPED");
  requests[1].resolve({ list: [{ _id: "shipped" }], page: 1, hasMore: true });
  await Promise.resolve();
  requests[0].resolve({ list: [{ _id: "old" }], page: 1, hasMore: false });
  await first;
  assert.deepStrictEqual(page.data.orders.map((order) => order._id), ["shipped"]);
  assert.strictEqual(page.data.hasMore, true);

  const more = page.loadOrders(false);
  page.selectTab({ currentTarget: { dataset: { status: "PAID" } } });
  requests[2].reject(new Error("old page failed"));
  await more;
  assert.strictEqual(page.data.loading, true);
  requests[3].resolve({ list: [{ _id: "paid" }], page: 1, hasMore: false });
  await new Promise(setImmediate);
  assert.deepStrictEqual(page.data.orders.map((order) => order._id), ["paid"]);
  assert.strictEqual(page.data.error, "");
  assert.strictEqual(page.data.loadingMore, false);
  page.data.hasMore = true;
  const failed = page.loadOrders(false);
  requests[4].reject(new Error("network"));
  await failed;
  assert.deepStrictEqual(page.data.orders.map((order) => order._id), ["paid"]);
  assert.strictEqual(page.data.moreError, "加载更多失败，点击重试");
  const retry = page.loadOrders(false);
  assert.strictEqual(requests[5].params.page, 2);
  requests[5].resolve({ list: [{ _id: "paid2" }], page: 2, hasMore: false });
  await retry;
  assert.deepStrictEqual(page.data.orders.map((order) => order._id), ["paid", "paid2"]);
  assert.strictEqual(page.data.moreError, "");
  const refresh = page.loadOrders(true);
  requests[6].reject(Object.assign(new Error("订单状态正在更新，请重试"), { code: "ORDER_LIST_REFRESH_REQUIRED" }));
  await refresh;
  assert.strictEqual(page.data.error, "订单状态正在更新");
  assert.strictEqual(page.data.loading, false);
  const recovered = page.loadOrders(true);
  requests[7].resolve({ list: [{ _id: "one" }], page: 1, hasMore: true });
  await recovered;
  const shifted = page.loadOrders(false);
  requests[8].reject(Object.assign(new Error("订单状态正在更新"), { code: "ORDER_LIST_REFRESH_REQUIRED" }));
  await shifted;
  page.loadMore();
  assert.strictEqual(requests[9].params.page, 1);
  requests[9].resolve({ list: [{ _id: "fresh" }], page: 1, hasMore: true });
  await new Promise(setImmediate);
  assert.deepStrictEqual(page.data.orders.map((order) => order._id), ["fresh"]);
  page.loadMore();
  assert.strictEqual(requests[10].params.page, 2);
  requests[10].resolve({ list: [{ _id: "next" }], page: 2, hasMore: false });
  await new Promise(setImmediate);
  assert.deepStrictEqual(page.data.orders.map((order) => order._id), ["fresh", "next"]);
  page.onLoad({ status: "REFUNDING" });
  assert.strictEqual(page.data.activeStatus, "REFUND");
  assert.strictEqual(requests[11].params.status, "REFUND");
  requests[11].resolve({ list: [], page: 1, hasMore: false });
  await new Promise(setImmediate);
  console.log("Order list ignores stale tab and pagination responses");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
