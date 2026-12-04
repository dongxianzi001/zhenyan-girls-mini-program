const assert = require("assert");
const Module = require("module");
let authorized = false, calls = [];
const db = { command: {} };
const original = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db };
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: authorized, identity: { uid: "admin" } }) };
    if (name === "./_shared/v3-weekly-simulated-coordinator") return { runSimulatedWeek: async (args) => { calls.push(args); return { completed: false, reason: "MORE_WORK", processed: 10 }; } };
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminRewardApi/index.js");
} finally { Module.prototype.require = original; }
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
async function main() {
  assert.strictEqual((await api.main({ action: "processV3SimulatedWeek", settlementDate: "2026-11-11" }, context)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual((await api.main({ action: "previewV3SimulatedPeer", postedId: "x" }, context)).code, "ADMIN_FORBIDDEN");
  authorized = true;
  assert.strictEqual((await api.main({ action: "processV3SimulatedWeek" }, { namespace: "wrong" })).code, "TEST_ENVIRONMENT_REQUIRED");
  const result = await api.main({ action: "processV3SimulatedWeek", settlementDate: "2026-11-11", now: "2099-01-01", maxItems: 1000, fundDomain: "REAL" }, context);
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.reason, "MORE_WORK");
  assert.strictEqual(calls[0].settlementDate, "2026-11-11");
  assert.strictEqual(calls[0].maxItems, 10);
  assert.strictEqual(calls[0].now, undefined);
  assert.strictEqual(calls[0].fundDomain, undefined);
  console.log("Simulated weekly entry requires TEST admin and ignores client clock and fund domain");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
