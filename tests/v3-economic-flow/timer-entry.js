const assert = require("assert");
const crypto = require("crypto");
const Module = require("module");
const token = crypto.randomBytes(32).toString("hex");
const old = process.env.V3_TIMER_TOKEN;
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
let runs = 0, receivedArgs;
const db = { collection() { return { where() { return { limit() { return { async get() { return { data: [] }; } }; } }; } }; } };
const original = Module.prototype.require;
let economy, monthly;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db };
    if (name === "./_shared/v3-economic-worker") return { runV3EconomicWorker: async (args) => { runs++; receivedArgs = args; return {}; } };
    return original.apply(this, arguments);
  };
  economy = require("../../cloudfunctions/v3EconomyWorker/index.js");
  monthly = require("../../cloudfunctions/v3MonthlyWorker/index.js");
} finally { Module.prototype.require = original; }
async function main() {
  process.env.V3_TIMER_TOKEN = token;
  assert.strictEqual((await economy.main({ Type: "Timer", Message: "a".repeat(64) }, ctx)).code, "TIMER_TRIGGER_REQUIRED");
  assert.strictEqual(runs, 0);
  assert.strictEqual((await economy.main({ Type: "Timer", Message: token }, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  const result = await economy.main({ Type: "Timer", Message: token, now: "2099-01-01", orderId: "forged" }, ctx);
  assert.strictEqual(result.success, true);
  assert.strictEqual(runs, 1);
  assert.strictEqual(receivedArgs.db, db);
  assert.strictEqual(receivedArgs.now, undefined);
  assert.strictEqual(receivedArgs.orderId, undefined);
  assert.strictEqual((await monthly.main({ Type: "Timer", Message: token }, ctx)).code, "V3_MONTH_CONTROL_NOT_READY");
  console.log("Economy timer requires its token and ignores caller-provided work parameters");
}
main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (old === undefined) delete process.env.V3_TIMER_TOKEN; else process.env.V3_TIMER_TOKEN = old;
});
