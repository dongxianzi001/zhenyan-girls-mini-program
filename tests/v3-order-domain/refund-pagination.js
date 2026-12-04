const assert = require("assert");
const Module = require("module");
const statuses = ["REFUND_REVIEW", "REFUND_PENDING", "REFUNDED"];
const orders = Array.from({ length: 22 }, (_, i) => ({ _id: `o${String(i).padStart(2, "0")}`, openid: "buyer", economicDomain: "V2", status: statuses[i % 3], createdAt: new Date(1000 * Math.floor(i / 2)) }));
orders.push({ _id: "other", openid: "other", status: "REFUNDED", createdAt: new Date(999999) });
let writes = 0;
const db = {
  command: { in: (values) => ({ values }) },
  collection(name) {
    assert.strictEqual(name, "orders");
    let filter, offset = 0, limit = 10;
    const sortFields = [];
    const matches = () => orders.filter((row) => row.openid === filter.openid && (filter.status.values || [filter.status]).includes(row.status));
    const query = {
      where(value) { filter = value; return query; }, orderBy(field) { sortFields.push(field); return query; },
      skip(value) { offset = value; return query; }, limit(value) { limit = value; return query; },
      async count() { return { total: matches().length }; },
      async get() { assert.deepStrictEqual(sortFields, ["createdAt", "_id"]); return { data: matches().sort((a, b) => b.createdAt - a.createdAt || b._id.localeCompare(a._id)).slice(offset, offset + limit) }; },
      async update() { writes++; }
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
  const results = [];
  for (let page = 1; page <= 3; page++) {
    const result = await api.main({ action: "listMyOrders", status: "REFUND", page, pageSize: 10 }, { namespace: "zhenyan-test-d2grtc0azb3718b06" });
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.data.total, 22);
    assert.strictEqual(result.data.hasMore, page < 3);
    results.push(...result.data.list);
  }
  assert.deepStrictEqual(results.map((row) => row._id), Array.from({ length: 22 }, (_, i) => `o${String(21 - i).padStart(2, "0")}`));
  assert.strictEqual(writes, 0);
  console.log("Refund history is globally ordered and paginated without writes");
})().catch((error) => { console.error(error); process.exitCode = 1; });
