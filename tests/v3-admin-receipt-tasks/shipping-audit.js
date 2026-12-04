const assert = require("assert");
const Module = require("module");
const now = new Date("2026-11-01T12:00:00Z");
let allowed = true, failAudit = false, failOrder = false;
let state = { orders: [{ _id: "o", orderNo: "NO1", economicDomain: "V3", status: "PAID", payAmountFen: 45000 }], adminAuditLogs: [] };
function collection(data, name) {
  let filter = {};
  const q = { where(value) { filter = value; return q; }, limit() { return q; },
    async get() { return { data: structuredClone((data[name] || []).filter((row) => Object.entries(filter).every(([k, v]) => row[k] === v))) }; },
    doc(id) { return { async update({ data: updates }) { if (name === "orders" && failOrder) throw new Error("ORDER_UPDATE_FAILED"); const row = data[name].find((item) => item._id === id); Object.entries(updates).forEach(([key, value]) => { row[key] = value && value.__set ? value.value : value; }); } }; },
    async add({ data: value }) { if (name === "adminAuditLogs" && failAudit) throw new Error("AUDIT_UNAVAILABLE"); data[name].push(value); return { _id: "audit" }; } };
  return q;
}
const db = { command: { set: (value) => ({ __set: true, value }) }, serverDate: () => now,
  collection(name) { return collection(state, name); }, async runTransaction(callback) {
    const copy = structuredClone(state); const result = await callback({ collection: (name) => collection(copy, name) }); state = copy; return { result };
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
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const request = { action: "shipOrder", orderId: "o", company: "物流", trackingNo: "TEST1234" };
async function main() {
  allowed = false;
  assert.strictEqual((await api.main(request, ctx)).code, "ADMIN_FORBIDDEN");
  allowed = true; failAudit = true;
  assert.strictEqual((await api.main(request, ctx)).success, false);
  assert.strictEqual(state.orders[0].status, "PAID");
  assert.strictEqual(state.adminAuditLogs.length, 0);
  failAudit = false;
  failOrder = true;
  assert.strictEqual((await api.main(request, ctx)).success, false);
  assert.strictEqual(state.orders[0].status, "PAID");
  assert.strictEqual(state.adminAuditLogs.length, 0);
  failOrder = false;
  assert.strictEqual((await api.main(request, ctx)).success, true);
  assert.strictEqual(state.orders[0].status, "SHIPPED");
  assert.deepStrictEqual(state.orders[0].shippedAt, now);
  assert.strictEqual(state.adminAuditLogs.length, 1);
  assert.strictEqual(state.adminAuditLogs[0].action, "shipOrder");
  assert.strictEqual(state.adminAuditLogs[0].beforeStatus, "PAID");
  assert.strictEqual(state.adminAuditLogs[0].afterStatus, "SHIPPED");
  assert.strictEqual((await api.main(request, ctx)).code, "INVALID_ORDER_STATUS");
  assert.strictEqual(state.adminAuditLogs.length, 1);
  assert.strictEqual((await api.main(request, { namespace: "wrong" })).code, "TEST_ENVIRONMENT_REQUIRED");
  console.log("V3 shipping audit transaction tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
