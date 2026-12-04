const assert = require("assert");
const Module = require("module");
let page;
const requests = [];
const service = { getMyOrders: () => new Promise((resolve) => requests.push(resolve)) };
global.Page = (value) => { page = value; };
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/order") return service;
    if (name === "../../utils/timeout") return { withTimeout: (promise) => original.call(this, name).withTimeout(promise, 5) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/order-list/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(patch) { Object.assign(this.data, patch); };
(async () => {
  await page.loadOrders(true);
  assert.equal(page.data.loading, false);
  assert.ok(page.data.error);
  const retry = page.loadOrders(true);
  requests[1]({ list: [{ _id: "current" }], page: 1, hasMore: true });
  await retry;
  requests[0]({ list: [{ _id: "late" }], page: 1, hasMore: false });
  await new Promise(setImmediate);
  assert.deepStrictEqual(page.data.orders.map((row) => row._id), ["current"]);
  assert.equal(page.data.error, "");
  await page.loadOrders(false);
  assert.equal(page.data.loadingMore, false);
  assert.ok(page.data.moreError);
  const moreRetry = page.loadOrders(false);
  requests[3]({ list: [{ _id: "next" }], page: 2, hasMore: false });
  await moreRetry;
  requests[2]({ list: [{ _id: "late-next" }], page: 2, hasMore: false });
  await new Promise(setImmediate);
  assert.deepStrictEqual(page.data.orders.map((row) => row._id), ["current", "next"]);
  console.log("Order list timeout, pagination retry and late responses: PASS");
})().catch((error) => { console.error(error); process.exitCode = 1; });
