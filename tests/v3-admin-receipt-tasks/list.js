const assert = require("assert"), Module = require("module");
let allowed = true, writes = 0;
const tasks = [
  { _id: "1", domain: "V3", status: "PENDING", eventId: "ORDER_RECEIVED:order-a", kind: "LIFETIME", attempts: 2, lastErrorCode: "TEST_ERROR" },
  { _id: "2", domain: "V3", status: "PENDING", eventId: "malformed", kind: "MARKET_SIMULATION", attempts: 0 },
  { _id: "3", domain: "V3", status: "DONE", eventId: "ORDER_RECEIVED:order-b" },
  { _id: "4", domain: "V2", status: "PENDING", eventId: "ORDER_RECEIVED:order-c" }
];
const db = { collection() {
  let filter = {}, offset = 0, size = 20;
  const q = { where(v) { filter = v; return q; }, orderBy() { return q; }, skip(v) { offset = v; return q; }, limit(v) { size = v; return q; },
    async count() { return { total: tasks.filter((row) => Object.entries(filter).every(([k, v]) => row[k] === v)).length }; },
    async get() { return { data: tasks.filter((row) => Object.entries(filter).every(([k, v]) => row[k] === v)).slice(offset, offset + size) }; },
    async update() { writes++; } };
  return q;
} };
const original = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db };
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: allowed, identity: { uid: "admin" } }) };
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminOrderApi/index.js");
} finally { Module.prototype.require = original; }

(async () => {
  const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  const event = { action: "listPendingV3Tasks", page: 1, pageSize: 1 };
  allowed = false; assert.strictEqual((await api.main(event, ctx)).code, "ADMIN_FORBIDDEN"); allowed = true;
  assert.strictEqual((await api.main(event, { namespace: "wrong" })).code, "TEST_ENVIRONMENT_REQUIRED");
  const first = await api.main(event, ctx);
  assert.strictEqual(first.data.total, 2);
  assert.strictEqual(first.data.list[0].orderId, "order-a");
  assert.strictEqual(first.data.list[0].lastErrorCode, "TEST_ERROR");
  const second = await api.main({ ...event, page: 2 }, ctx);
  assert.strictEqual(second.data.list[0].orderId, "");
  assert.strictEqual((await api.main({ ...event, page: 1001 }, ctx)).code, "INVALID_REQUEST");
  assert.strictEqual(writes, 0);
  console.log("V3 pending economic tasks admin listing passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
