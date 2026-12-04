const assert = require("assert");
const { fixture, database } = require("./run");
const { runDirectWeek } = require("../../cloudfunctions/shared/v3-weekly-direct-coordinator");
async function main() {
  const state = fixture();
  state.v3EconomicTasks[1].status = "PENDING";
  state.v3SimulatedMarketSources = [];
  state.v3SimulatedDirectWeeklyRuns = [];
  state.v3SimulatedDirectWeeklyItems = [];
  state.v3SimulatedWeeklyPosted = [];
  const args = { db: database(state), settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"),
    runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" }, maxItems: 1 };
  const first = await runDirectWeek(args);
  assert.strictEqual(first.reason, "MORE_WORK");
  assert.strictEqual(state.v3SimulatedWeeklyPosted.length, 1);
  assert.strictEqual((await runDirectWeek(args)).completed, true);
  assert.strictEqual((await runDirectWeek(args)).reason, "ALREADY_COMPLETE");
  assert.strictEqual(state.v3SimulatedWeeklyPosted.length, 1);
  assert.strictEqual(state.v3EconomicTasks[1].status, "PENDING");
  assert.strictEqual(state.v3SimulatedWeeklyPosted[0].fundDomain, "TEST_SIMULATION");
  console.log("Independent DIRECT coordinator passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
