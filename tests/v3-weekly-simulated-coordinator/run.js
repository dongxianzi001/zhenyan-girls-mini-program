const assert = require("assert");
const { database } = require("../v3-weekly-simulated-post/run");
const { runSimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-simulated-coordinator");
async function main() {
  const db = database(), args = { db, settlementDate: "2026-10-28", now: new Date("2026-10-27T16:00:00Z"), runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" }, maxItems: 1 };
  await assert.rejects(runSimulatedWeek({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  db.mutate((state) => { state.v3WeeklySettlementControl[0].previousInstancesDrained = false; });
  await assert.rejects(runSimulatedWeek(args), { code: "V3_WEEK_CONTROL_NOT_READY" });
  db.mutate((state) => { state.v3WeeklySettlementControl[0].previousInstancesDrained = true; });
  assert.strictEqual((await runSimulatedWeek(args)).reason, "MORE_WORK");
  assert.strictEqual(db.state().v3SimulatedWeeklyRuns[0].nextIndex, 1);
  assert.strictEqual((await runSimulatedWeek(args)).reason, "MORE_WORK");
  assert.strictEqual(db.state().v3SimulatedWeeklyRuns[0].nextIndex, 2);
  assert.strictEqual((await runSimulatedWeek(args)).completed, true);
  assert.strictEqual((await runSimulatedWeek(args)).reason, "ALREADY_COMPLETE");
  assert.deepStrictEqual(db.state().wallets, [{ _id: "old", availableFen: 100 }]);
  console.log("V3 simulated weekly coordinator tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
