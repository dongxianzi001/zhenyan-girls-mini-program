const assert = require("assert");
const { fixture, database } = require("../v3-weekly-source-scan/run");
const { runDirectWeek } = require("../../cloudfunctions/shared/v3-weekly-direct-coordinator");
const { runSimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-simulated-coordinator");
async function main() {
  const state = fixture(), market = structuredClone(state.v3SimulatedMarketSources), team = structuredClone(state.v3SimulatedTeamRewards);
  state.v3EconomicTasks[1].status = "PENDING";
  state.v3SimulatedMarketSources = []; state.v3SimulatedTeamRewards = [];
  state.v3SimulatedDirectWeeklyRuns = []; state.v3SimulatedDirectWeeklyItems = [];
  state.v3SimulatedWeeklyRuns = []; state.v3SimulatedWeeklyItems = []; state.v3SimulatedWeeklyPosted = [];
  state.wallets = [{ _id: "old", availableFen: 100 }];
  const args = { db: database(state), settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"),
    runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" }, maxItems: 1 };
  assert.strictEqual((await runDirectWeek(args)).reason, "MORE_WORK");
  assert.strictEqual((await runDirectWeek(args)).completed, true);
  assert.strictEqual(state.v3SimulatedWeeklyPosted.length, 1);
  state.v3EconomicTasks[1].status = "DONE";
  state.v3SimulatedMarketSources = market; state.v3SimulatedTeamRewards = team;
  let result;
  for (let i = 0; i < 8; i++) { result = await runSimulatedWeek(args); if (result.completed) break; }
  assert.strictEqual(result.completed, true);
  assert.deepStrictEqual(state.v3SimulatedWeeklyPosted.map((row) => row.type).sort(), ["DIRECT", "TEAM"]);
  assert.strictEqual(state.v3SimulatedWeeklyPosted.filter((row) => row.type === "DIRECT").length, 1);
  assert.deepStrictEqual(state.wallets, [{ _id: "old", availableFen: 100 }]);
  console.log("Independent DIRECT then TEAM weekly recovery passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
