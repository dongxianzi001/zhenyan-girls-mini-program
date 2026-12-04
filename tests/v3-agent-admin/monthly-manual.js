const assert = require("assert");
const Module = require("module");
let authorized = false, control = null, calls = [];
const db = { collection: () => ({ where: () => ({ limit: () => ({ get: async () => ({ data: control ? [control] : [] }) }) }) }) };
const original = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db };
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: authorized, identity: { uid: "admin" } }) };
    if (name === "./_shared/v3-monthly-promotion-coordinator") return { runMonthlyPromotion: async (args) => { calls.push(args); return { completed: false, reason: "MORE_WORK", processed: 10 }; } };
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminAgentApi/index.js");
} finally { Module.prototype.require = original; }
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
async function main() {
  assert.strictEqual((await api.main({ action: "processV3MonthlyPromotion" }, ctx)).code, "ADMIN_FORBIDDEN");
  authorized = true;
  assert.strictEqual((await api.main({ action: "processV3MonthlyPromotion" }, { namespace: "wrong" })).code, "TEST_ENVIRONMENT_REQUIRED");
  assert.strictEqual((await api.main({ action: "processV3MonthlyPromotion" }, ctx)).code, "V3_MONTH_CONTROL_NOT_READY");
  control = { domain: "V3", firstMonth: "9998-12" };
  assert.strictEqual((await api.main({ action: "processV3MonthlyPromotion" }, ctx)).data.reason, "NOT_DUE");
  control = { domain: "V3", firstMonth: "2020-01", lastCompletedMonth: "2020-02", activeMonth: "2020-04" };
  assert.strictEqual((await api.main({ action: "processV3MonthlyPromotion" }, ctx)).code, "V3_MONTH_PREDECESSOR_INCOMPLETE");
  control.activeMonth = "2020-03";
  const result = await api.main({ action: "processV3MonthlyPromotion", month: "2099-01", now: "2099-01-01", maxItems: 1000 }, ctx);
  assert.strictEqual(result.data.month, "2020-03");
  assert.strictEqual(result.data.reason, "MORE_WORK");
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].effectiveMonth, "2020-03");
  assert.strictEqual(calls[0].maxItems, 10);
  assert.ok(calls[0].now instanceof Date && calls[0].now.getFullYear() < 2099);
  console.log("TEST manual monthly entry requires admin and uses server-selected month");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
