const assert = require("assert");
const Module = require("module");

const now = Date.now();
const orders = Array.from({ length: 16 }, (_, i) => ({
  _id: `o${String(i).padStart(2, "0")}`, openid: "buyer", economicDomain: "V3", status: "PENDING_PAYMENT",
  createdAt: new Date(now - i * 1000), expiresAt: new Date(now + (i < 10 ? -60000 : 60000))
}));
orders.push({ _id: "other", openid: "other", economicDomain: "V3", status: "PENDING_PAYMENT", createdAt: new Date(now), expiresAt: new Date(now - 60000) });
const db = {
  command: { in: (values) => ({ inValues: values }) }, serverDate: () => new Date(now),
  collection(name) {
    assert.strictEqual(name, "orders");
    let filter = {}, offset = 0, limit = Infinity;
    const matches = () => orders.filter((row) => Object.entries(filter).every(([key, value]) => value && value.inValues ? value.inValues.includes(row[key]) : row[key] === value));
    const query = {
      where(value) { filter = value; return query; }, orderBy() { return query; },
      skip(value) { offset = value; return query; }, limit(value) { limit = value; return query; },
      async get() { return { data: matches().sort((a, b) => b.createdAt - a.createdAt).slice(offset, offset + limit).map((row) => ({ ...row })) }; },
      async count() { return { total: matches().length }; },
      async update({ data }) { const rows = matches(); rows.forEach((row) => Object.assign(row, data)); return { stats: { updated: rows.length } }; }
    };
    return query;
  }
};
const original = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db, getWXContext: () => ({ OPENID: "buyer" }) };
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/orderApi/index.js");
} finally { Module.prototype.require = original; }

(async () => {
  const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  const first = await api.main({ action: "listMyOrders", status: "PENDING_PAYMENT", page: 1, pageSize: 5 }, ctx);
  assert.strictEqual(first.success, true);
  assert.deepStrictEqual(first.data.list.map((row) => row._id), ["o10", "o11", "o12", "o13", "o14"]);
  assert.strictEqual(first.data.total, 6);
  assert.strictEqual(first.data.hasMore, true);
  const second = await api.main({ action: "listMyOrders", status: "PENDING_PAYMENT", page: 2, pageSize: 5 }, ctx);
  assert.deepStrictEqual(second.data.list.map((row) => row._id), ["o15"]);
  assert.strictEqual(second.data.hasMore, false);
  assert.strictEqual(orders.find((row) => row._id === "other").status, "PENDING_PAYMENT");
  orders.slice(0, 10).forEach((row) => { row.status = "PENDING_PAYMENT"; });
  orders.find((row) => row._id === "other").economicDomain = "V2";
  let adminApi;
  try {
    Module.prototype.require = function (name) {
      if (name === "wx-server-sdk") return { init() {}, database: () => db };
      if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: true, identity: { uid: "admin" } }) };
      return original.apply(this, arguments);
    };
    adminApi = require("../../cloudfunctions/adminOrderApi/index.js");
  } finally { Module.prototype.require = original; }
  const adminFirst = await adminApi.main({ action: "listOrders", status: "PENDING_PAYMENT", economicDomain: "V3", page: 1, pageSize: 5 }, ctx);
  assert.strictEqual(adminFirst.success, true);
  assert.deepStrictEqual(adminFirst.data.list.map((row) => row._id), ["o10", "o11", "o12", "o13", "o14"]);
  assert.strictEqual(adminFirst.data.total, 6);
  const adminSecond = await adminApi.main({ action: "listOrders", status: "PENDING_PAYMENT", economicDomain: "V3", page: 2, pageSize: 5 }, ctx);
  assert.deepStrictEqual(adminSecond.data.list.map((row) => row._id), ["o15"]);
  assert.strictEqual(adminSecond.data.hasMore, false);
  assert.strictEqual(orders.find((row) => row._id === "other").status, "PENDING_PAYMENT");
  const backlog = Array.from({ length: 26 }, (_, i) => ({
    _id: `backlog${String(i).padStart(2, "0")}`, openid: "buyer", economicDomain: "V3", status: "PENDING_PAYMENT",
    createdAt: new Date(now - i), expiresAt: new Date(now - 60000)
  }));
  orders.push(...backlog);
  for (const [service, options] of [[api, {}], [adminApi, { economicDomain: "V3" }]]) {
    backlog.forEach((row) => { row.status = "PENDING_PAYMENT"; });
    const request = { action: "listMyOrders", status: "PENDING_PAYMENT", page: 1, pageSize: 5, ...options };
    if (service === adminApi) request.action = "listOrders";
    const limited = await service.main(request, ctx);
    assert.strictEqual(limited.code, "ORDER_LIST_REFRESH_REQUIRED");
    assert.strictEqual(backlog.filter((row) => row.status === "PENDING_PAYMENT").length, 1);
    const retried = await service.main(request, ctx);
    assert.strictEqual(retried.success, true);
    assert.strictEqual(retried.data.total, 6);
    assert.deepStrictEqual(retried.data.list.map((row) => row._id), ["o10", "o11", "o12", "o13", "o14"]);
  }
  orders.push({ _id: "legacy-refunding", openid: "buyer", economicDomain: "V2", status: "REFUNDING", createdAt: new Date(now) });
  orders.push({ _id: "other-refunding", openid: "other", economicDomain: "V2", status: "REFUNDING", createdAt: new Date(now) });
  const history = await api.main({ action: "listMyOrders", status: "REFUND", page: 1, pageSize: 5 }, ctx);
  assert.strictEqual(history.success, true);
  assert.deepStrictEqual(history.data.list.map((row) => row._id), ["legacy-refunding"]);
  assert.strictEqual(history.data.total, 1);
  console.log("Pending pagination and historical refund filtering passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
