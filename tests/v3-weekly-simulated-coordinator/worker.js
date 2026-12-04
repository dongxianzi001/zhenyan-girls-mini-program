const assert = require("assert");
const crypto = require("crypto");
const Module = require("module");
const RealDate = Date;
const token = crypto.randomBytes(32).toString("hex");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
let current = "2026-11-10T15:59:59Z", calls = [], directCalls = [], peerCalls = [], readyCalls = [], formalCalls = [], secondWeek = false, failFirstPeer = false, deferred = false, deferredCode = "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED";
global.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [current])); } static now() { return new RealDate(current).getTime(); } };
const control = { domain: "V3", receiptWritersFenced: true, previousInstancesDrained: true, fenceStartedAt: new Date("2026-10-27T14:00:00Z") };
const completed = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "SIMULATION_COMPLETE", settlementDate: "2026-11-04", snapshotVerified: true, itemCount: 1, nextIndex: 1 };
const db = { collection(name) { return { where({ _id }) { return { limit() { return { async get() { return { data: name === "v3WeeklySettlementControl" ? [control] : name === "v3SimulatedWeeklyRuns" && _id === "V3_SIM_WEEK:2026-11-04" ? [completed] : name === "v3SimulatedWeeklyRuns" && secondWeek && _id === "V3_SIM_WEEK:2026-11-11" ? [{ ...completed, settlementDate: "2026-11-11" }] : deferred && name === "v3ReceiptWeeks" ? [{ domain: "V3", week: "2026-11-11", status: "CLOSED", boundaryCount: 0, revision: 1 }] : deferred && name === "v3EconomicTasks" ? [{ domain: "V3", eventId: "event", kind: "MARKET_SIMULATION", status: "PENDING", lastErrorCode: deferredCode }] : [] }; } }; } }; } }; } };
const original = Module.prototype.require;
const { isFormalDirectWeekRuntime } = require("../../cloudfunctions/shared/v3-formal-direct-coordinator");
const { isFormalTeamWeekRuntime } = require("../../cloudfunctions/shared/v3-formal-team-post");
const { isFormalPeerRuntime } = require("../../cloudfunctions/shared/v3-formal-peer-accrual");
const formalTeamCalls = [];
const formalPeerCalls = [];
let worker;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db };
    if (name === "./_shared/v3-weekly-simulated-coordinator") return { runSimulatedWeek: async (args) => { calls.push(args); if (deferred && args.settlementDate === "2026-11-11") throw Object.assign(Error("pending"), { code: "V3_WEEK_MARKET_INVALID" }); return { completed: true }; } };
    if (name === "./_shared/v3-weekly-direct-coordinator") return { runDirectWeek: async (args) => { directCalls.push(args); return { completed: true }; } };
    if (name === "./_shared/v3-formal-direct-coordinator") return { isFormalDirectWeekRuntime,
      runFormalDirectWeek: async (args) => { formalCalls.push(args); return { completed: true }; } };
    if (name === "./_shared/v3-formal-team-post") return { isFormalTeamWeekRuntime,
      runFormalTeamBatch: async (args) => { formalTeamCalls.push(args); return { processed: 1 }; } };
    if (name === "./_shared/v3-formal-peer-accrual") return { isFormalPeerRuntime,
      runFormalPeerBatch: async (args) => { formalPeerCalls.push(args); return { accrued: 1 }; } };
    if (name === "./_shared/v3-weekly-source-scan") return { scanEvents: async () => [{ _id: "event" }] };
    if (name === "./_shared/v3-weekly-team-ready-coordinator") return { processReadyTeamBatch: async (args) => { readyCalls.push(args); return { processed: 1, peerErrors: [], deferredEventCount: 1, status: "TEST_SIMULATION" }; } };
    if (name === "./_shared/v3-simulated-peer-batch") return { processSimulatedPeerBatch: async (args) => { peerCalls.push(args); if (failFirstPeer && args.settlementDate === "2026-11-04") throw Object.assign(Error("pending"), { code: "V3_PEER_MANUAL_CROSS_PERIOD_UNRESOLVED" }); return { completed: true }; } };
    return original.apply(this, arguments);
  };
  worker = require("../../cloudfunctions/v3WeeklyWorker/index.js");
} finally { Module.prototype.require = original; }
const oldToken = process.env.V3_TIMER_TOKEN;
async function main() {
  process.env.V3_TIMER_TOKEN = token;
  assert.strictEqual((await worker.main({ Type: "Timer", Message: "0".repeat(64) }, ctx)).code, "TIMER_TRIGGER_REQUIRED");
  assert.strictEqual((await worker.main({ Type: "Timer", Message: token }, { namespace: "wrong" })).code, "TEST_ENVIRONMENT_REQUIRED");
  const event = { Type: "Timer", Message: token, settlementDate: "2099-01-01", now: "2099-01-01" };
  const early = await worker.main(event, ctx);
  assert.strictEqual(early.data.reason, "NOT_DUE");
  assert.strictEqual(early.data.settlementDate, "2026-11-11");
  assert.strictEqual(peerCalls[0].settlementDate, "2026-11-04");
  assert.strictEqual(calls.length, 0);
  current = "2026-11-10T16:00:00Z";
  const due = await worker.main(event, ctx);
  assert.strictEqual(due.success, true);
  assert.strictEqual(calls[0].settlementDate, "2026-11-11");
  assert.strictEqual(directCalls[0].settlementDate, "2026-11-11");
  assert.strictEqual(calls[0].now.toISOString(), "2026-11-10T16:00:00.000Z");
  secondWeek = true; failFirstPeer = true; peerCalls = [];
  const isolated = await worker.main(event, ctx);
  assert.deepStrictEqual(peerCalls.map((x) => x.settlementDate), ["2026-11-04", "2026-11-11"]);
  assert.strictEqual(isolated.data.peerErrors[0].error, "V3_PEER_MANUAL_CROSS_PERIOD_UNRESOLVED");
  assert.strictEqual(isolated.data.peer.settlementDate, "2026-11-11");
  secondWeek = false; deferred = true; current = "2026-11-17T16:00:00Z"; calls = [];
  const continued = await worker.main(event, ctx);
  assert.deepStrictEqual(calls.map((x) => x.settlementDate), ["2026-11-11", "2026-11-18"]);
  assert.strictEqual(continued.data.deferredWeeks[0].deferredReason, "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED");
  assert.strictEqual(continued.data.deferredWeeks[0].readyTeam.processed, 1);
  assert.deepStrictEqual(readyCalls.map((x) => x.settlementDate), ["2026-11-11"]);
  deferredCode = "UNEXPECTED_ERROR";
  assert.strictEqual((await worker.main(event, ctx)).code, "V3_WEEK_MARKET_INVALID");
  assert.strictEqual(readyCalls.length, 1);
  deferred = false;
  completed.fundDomain = "FORMAL";
  assert.strictEqual((await worker.main(event, ctx)).code, "V3_WEEK_RUN_INVALID");
  const formalContext = { namespace: "cloud1-d0gg4j781065160fc" };
  const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_ORDER_RELEASE", "V3_FORMAL_DIRECT_WEEK_RELEASE", "V3_FORMAL_TEAM_WEEK_RELEASE",
    "V3_FORMAL_PEER_ACCRUAL_RELEASE"];
  const previous = keys.map((key) => process.env[key]);
  try {
    for (const key of keys) delete process.env[key];
    process.env.TCB_ENV = formalContext.namespace;
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    assert.strictEqual((await worker.main({ ...event, V3_FORMAL_DIRECT_WEEK_RELEASE: "enabled" }, formalContext)).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env.V3_FORMAL_DIRECT_WEEK_RELEASE = "enabled";
    assert.strictEqual((await worker.main({ ...event, Message: "0".repeat(64) }, formalContext)).code, "TIMER_TRIGGER_REQUIRED");
    assert.strictEqual((await worker.main(event, ctx)).code, "TEST_ENVIRONMENT_REQUIRED");
    assert.strictEqual((await worker.main(event, formalContext)).data.completed, true);
    assert.deepStrictEqual(formalCalls, [{ db, runtimeContext: formalContext }]);
    assert.deepStrictEqual(formalTeamCalls, []);
    process.env.V3_FORMAL_TEAM_WEEK_RELEASE = "enabled";
    assert.deepStrictEqual((await worker.main(event, formalContext)).data.team, { processed: 1 });
    assert.deepStrictEqual(formalTeamCalls, [{ db, runtimeContext: formalContext }]);
    assert.deepStrictEqual(formalPeerCalls, []);
    process.env.V3_FORMAL_PEER_ACCRUAL_RELEASE = "enabled";
    assert.deepStrictEqual((await worker.main(event, formalContext)).data.peer, { accrued: 1 });
    assert.deepStrictEqual(formalPeerCalls, [{ db, runtimeContext: formalContext }]);
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
  console.log("Weekly worker enforces token, chronological periods, Beijing settlement time and formal runtime isolation");
}
main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  global.Date = RealDate;
  if (oldToken === undefined) delete process.env.V3_TIMER_TOKEN; else process.env.V3_TIMER_TOKEN = oldToken;
});
