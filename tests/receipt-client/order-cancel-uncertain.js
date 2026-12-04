const assert = require("assert");
const Module = require("module");

async function checkPage(path, isList) {
  let page, error, refreshed = 0, hang = false;
  const messages = [];
  const app = { globalData: {} };
  const service = {
    cancelOrder: () => hang ? new Promise(() => {}) : Promise.reject(error),
    getOrderDetail: () => { refreshed++; return Promise.resolve({ order: {} }); },
    getMyOrders: () => { refreshed++; return Promise.resolve({ list: [], page: 1, hasMore: false }); }
  };
  global.Page = (definition) => { page = definition; };
  global.getApp = () => app;
  global.wx = {
    showModal(options) { messages.push(options); if (options.success) options.success({ confirm: true }); },
    showToast(options) { messages.push(options); }
  };
  const original = Module.prototype.require;
  try {
    Module.prototype.require = function (name) {
      return name === "../../services/order" ? service : original.apply(this, arguments);
    };
    require(path);
  } finally { Module.prototype.require = original; }
  page.data = Object.assign({}, page.data);
  page.setData = function (changes) { Object.assign(this.data, changes); };
  page.orderId = "order-1";
  const event = { currentTarget: { dataset: { id: "order-1" } } };
  error = Object.assign(new Error("network"), { orderStage: "CALL_FUNCTION_FAILED" });
  page.cancelOrder(event);
  await new Promise((resolve) => setImmediate(resolve));
  assert(messages.some((item) => item.title === "取消结果待确认"));
  assert.strictEqual(refreshed, 1);
  if (!isList) assert.strictEqual(app.globalData.orderListNeedsRefresh, true);
  messages.length = 0;
  error = Object.assign(new Error("订单不能取消"), { orderStage: "ORDER_API_BUSINESS_ERROR" });
  page.cancelOrder(event);
  await new Promise((resolve) => setImmediate(resolve));
  assert(messages.some((item) => item.title === "订单不能取消"));
  assert(!messages.some((item) => item.title === "取消结果待确认"));
  assert.strictEqual(refreshed, 2);

  messages.length = 0;
  error = Object.assign(new Error("订单服务暂不可用"), { orderStage: "ORDER_API_BUSINESS_ERROR", code: "INTERNAL_ERROR" });
  page.cancelOrder(event);
  await new Promise((resolve) => setImmediate(resolve));
  assert(messages.some((item) => item.title === "取消结果待确认"));
  assert.strictEqual(refreshed, 3);

  messages.length = 0;
  hang = true;
  let expire;
  const originalTimeout = global.setTimeout;
  global.setTimeout = (fn) => { expire = fn; return 0; };
  try {
    page.cancelOrder(event);
    assert.strictEqual(typeof expire, "function");
    expire();
    await new Promise((resolve) => setImmediate(resolve));
  } finally { global.setTimeout = originalTimeout; }
  assert(messages.some((item) => item.title === "取消结果待确认"));
  assert.strictEqual(refreshed, 4);
  assert.strictEqual(isList ? page.data.actionLoadingId : page.data.actionLoading, isList ? "" : false);
}

(async () => {
  await checkPage("../../miniprogram/pages/order-detail/index.js", false);
  await checkPage("../../miniprogram/pages/order-list/index.js", true);
  console.log("Order cancellation uncertain-result handling passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
