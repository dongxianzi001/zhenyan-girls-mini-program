const assert = require("assert");
const Module = require("module");
const requests = [];
let page;
global.Page = (definition) => { page = definition; };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/referral") return { listMyV3ReceivedTeamOrders: (params) => new Promise((resolve, reject) => requests.push({ params, resolve, reject })) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/v3-team-orders/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (data) { Object.assign(this.data, data); };

(async () => {
  page.onLoad();
  page.onShow();
  assert.strictEqual(requests.length, 1);
  requests[0].resolve({ list: [{ _id: "old", amountFen: 100, receivedAt: new Date() }], page: 1, hasMore: true });
  await page.pending;
  const more = page.loadOrders(false);
  page.onShow();
  assert.strictEqual(requests[2].params.page, 1);
  const refresh = page.pending;
  requests[2].resolve({ list: [{ _id: "new", amountFen: 200, receivedAt: new Date() }], page: 1, hasMore: false });
  await refresh;
  requests[1].resolve({ list: [{ _id: "stale", amountFen: 100, receivedAt: new Date() }], page: 2, hasMore: false });
  await more;
  assert.deepStrictEqual(page.data.list.map((item) => item._id), ["new"]);
  assert.strictEqual(page.data.loadingMore, false);
  assert.strictEqual(page.data.error, "");
  const failedRefresh = page.loadOrders(true);
  requests[3].reject(new Error("refresh failed"));
  await failedRefresh;
  page.onReachBottom();
  assert.strictEqual(requests.length, 4);
  const retryRefresh = page.retry();
  assert.strictEqual(requests[4].params.page, 1);
  requests[4].resolve({ list: [{ _id: "refreshed", amountFen: 300, receivedAt: new Date() }], page: 1, hasMore: true });
  await retryRefresh;
  assert.deepStrictEqual(page.data.list.map((item) => item._id), ["refreshed"]);
  const failedMore = page.loadOrders(false);
  requests[5].reject(new Error("load more failed"));
  await failedMore;
  const retryMore = page.retry();
  assert.strictEqual(requests[6].params.page, 2);
  requests[6].resolve({ list: [{ _id: "next", amountFen: 400, receivedAt: new Date() }], page: 2, hasMore: false });
  await retryMore;
  assert.deepStrictEqual(page.data.list.map((item) => item._id), ["refreshed", "next"]);
  console.log("V3 team orders refresh ignores stale pagination");
})().catch((error) => { console.error(error); process.exitCode = 1; });
