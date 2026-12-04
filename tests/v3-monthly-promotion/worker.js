const assert = require("assert");
const crypto = require("crypto");
const Module = require("module");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
let control = null; let calls = [];
const db = { collection() { return { where() { return { limit() { return { async get() { return { data: control ? [control] : [] }; } }; } }; } }; } };
const original = Module.prototype.require; let worker;
try { Module.prototype.require = function (name) {
  if (name === "wx-server-sdk") return { init() {}, database: () => db };
  if (name === "./_shared/v3-monthly-promotion-coordinator") return { async runMonthlyPromotion(args) { calls.push(args); return { completed: false, reason: "MORE_WORK" }; } };
  return original.apply(this, arguments);
}; worker = require("../../cloudfunctions/v3MonthlyWorker/index.js"); }
finally { Module.prototype.require = original; }
async function main() {
  const saved = process.env.TRIGGER_SRC;
  const savedToken = process.env.V3_TIMER_TOKEN;
  const token = crypto.randomBytes(32).toString("hex");
  try {
    delete process.env.TRIGGER_SRC;
    delete process.env.V3_TIMER_TOKEN;
    assert.strictEqual((await worker.main({ Type: "Timer", month: "2000-01" }, ctx)).code, "TIMER_SOURCE_UNVERIFIED");
    process.env.V3_TIMER_TOKEN = token;
    process.env.TRIGGER_SRC = "timer";
    assert.strictEqual((await worker.main({}, { namespace: "wrong" })).code, "TEST_ENVIRONMENT_REQUIRED");
    assert.strictEqual((await worker.main({}, ctx)).code, "TIMER_TRIGGER_REQUIRED");
    control = { domain: "V3", firstMonth: "9998-12", lastCompletedMonth: null };
    assert.strictEqual((await worker.main({ Type: "Timer", Message: token, month: "2000-01" }, ctx)).data.reason, "NOT_DUE");
    control = { domain: "V3", firstMonth: "2000-01", lastCompletedMonth: "2000-01", activeMonth: "2000-03" };
    assert.strictEqual((await worker.main({ Type: "Timer", Message: token }, ctx)).code, "V3_MONTH_PREDECESSOR_INCOMPLETE");
    control.activeMonth = "2000-02";
    const result = await worker.main({ Type: "Timer", Message: token, month: "2099-01", now: "2099-01-01", userId: "attacker" }, ctx);
    assert.strictEqual(result.data.reason, "MORE_WORK");
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].effectiveMonth, "2000-02");
    assert.strictEqual(calls[0].userId, undefined);
    assert.strictEqual(calls[0].formal, false);

    const formalEnv = "cloud1-d0gg4j781065160fc";
    const formalContext = { namespace: formalEnv };
    const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_ORDER_RELEASE", "V3_FORMAL_MONTHLY_RELEASE"];
    const savedFormal = keys.map((key) => process.env[key]);
    const timer = { Type: "Timer", Message: token, month: "2099-01" };
    try {
      process.env.TCB_ENV = formalEnv;
      process.env.SCF_NAMESPACE = formalEnv;
      process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
      delete process.env.V3_FORMAL_MONTHLY_RELEASE;
      assert.strictEqual((await worker.main(timer, formalContext)).code, "TEST_ENVIRONMENT_REQUIRED");
      process.env.V3_FORMAL_MONTHLY_RELEASE = "enabled";
      assert.strictEqual((await worker.main({ ...timer, Message: "0".repeat(64) }, formalContext)).code, "TIMER_TRIGGER_REQUIRED");
      assert.strictEqual((await worker.main(timer, formalContext)).code, "V3_MONTH_CONTROL_NOT_READY");
      control = { ...control, fundDomain: "FORMAL", isTestData: false };
      assert.strictEqual((await worker.main(timer, formalContext)).data.reason, "MORE_WORK");
      assert.strictEqual(calls.length, 2);
      assert.strictEqual(calls[1].formal, true);
      assert.strictEqual(calls[1].effectiveMonth, "2000-02");
    } finally {
      keys.forEach((key, index) => {
        if (savedFormal[index] === undefined) delete process.env[key];
        else process.env[key] = savedFormal[index];
      });
    }
    console.log("V3 monthly worker entry tests passed");
  } finally {
    if (saved === undefined) delete process.env.TRIGGER_SRC; else process.env.TRIGGER_SRC = saved;
    if (savedToken === undefined) delete process.env.V3_TIMER_TOKEN; else process.env.V3_TIMER_TOKEN = savedToken;
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
