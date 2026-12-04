const assert = require("assert");
const Module = require("module");
const now = new Date();
const rows = {
  users: [{ _id: "parent", openid: "wx-parent" }, { _id: "child", openid: "wx-child", referrerUserId: "parent", nickname: "Child" }],
  orders: [
    { _id: "old", openid: "wx-child", status: "RECEIVED", payAmountFen: 100, createdAt: now },
    { _id: "explicit-v2", economicDomain: "V2", openid: "wx-child", status: "PAID", payAmountFen: 200, createdAt: now },
    { _id: "v3", economicDomain: "V3", openid: "wx-child", status: "RECEIVED", payAmountFen: 999900, createdAt: now },
    { _id: "unknown", economicDomain: "V4", openid: "wx-child", status: "PAID", payAmountFen: 999900, createdAt: now }
  ],
  performanceRecords: [{ _id: "perf-old", orderId: "old", ancestorUserIds: "parent", performanceFen: 100 },
    { _id: "perf-v3", orderId: "v3", ancestorUserIds: "parent", performanceFen: 999900 }]
};
function collection(name) {
  let query = {}, offset = 0, size = 100;
  const chain = { where(value) { query = value; return chain; }, skip(value) { offset = value; return chain; },
    limit(value) { size = value; return chain; }, async get() {
      const result = (rows[name] || []).filter((row) => Object.entries(query).every(([key, value]) =>
        value && value.in ? value.in.includes(row[key]) : row[key] === value));
      return { data: result.slice(offset, offset + size) };
    } };
  return chain;
}
const db = { command: { in: (values) => ({ in: values }), aggregate: {} }, collection };
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: "wx-parent" }) };
const original = Module.prototype.require;
let api;
try { Module.prototype.require = function (name) { return name === "wx-server-sdk" ? cloud : original.apply(this, arguments); }; api = require("../../cloudfunctions/businessApi/index.js"); }
finally { Module.prototype.require = original; }
async function main() {
  const result = await api.main({ action: "listMyTeamOrders" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" });
  assert.strictEqual(result.success, true);
  assert.deepStrictEqual(result.data.list.map((row) => row._id).sort(), ["explicit-v2", "old"]);
  assert.strictEqual(result.data.total, 2);
  assert.strictEqual(result.data.summaries.today.orderAmountFen, 300);
  assert.strictEqual(result.data.summaries.today.performanceFen, 100);
  for (let i = 0; i < 3000; i += 1) rows.orders.push({ _id: `v3-${i}`, economicDomain: "V3", openid: "wx-child", status: "PAID", payAmountFen: 1, createdAt: now });
  const capped = await api.main({ action: "listMyTeamOrders" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" });
  assert.strictEqual(capped.success, true);
  assert.strictEqual(capped.data.truncated, true);
  assert.deepStrictEqual(capped.data.list.map((row) => row._id).sort(), ["explicit-v2", "old"]);
  rows.users.push({ _id: "duplicate", openid: "wx-parent" });
  const ambiguous = await api.main({ action: "listMyTeamOrders" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" });
  assert.strictEqual(ambiguous.code, "USER_IDENTITY_AMBIGUOUS");
  assert.strictEqual(ambiguous.data, undefined);
  console.log("V2 team orders cannot expose V3 or unknown domains");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
