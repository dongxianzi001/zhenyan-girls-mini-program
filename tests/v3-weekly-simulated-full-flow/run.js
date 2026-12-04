const assert = require("assert");
const { fixture, database } = require("../v3-weekly-source-scan/run");
const { runSimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-simulated-coordinator");
const { verifySimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-snapshot-verify");
const { evidenceHash } = require("../../cloudfunctions/shared/v3-weekly-evidence");
async function main() {
  const state = fixture();
  state.v3ReceiptWeeks[0].status = "OPEN"; delete state.v3ReceiptWeeks[0].closedAt;
  state.v3SimulatedWeeklyRuns = []; state.v3SimulatedWeeklyItems = []; state.v3SimulatedWeeklyPosted = [];
  state.wallets = [{ _id: "old", availableFen: 100 }];
  const events = structuredClone(state.v3EconomicEvents), db = database(state);
  const originalCollection = db.collection; let eventScans = 0;
  db.collection = (name) => {
    const query = originalCollection(name), originalGet = query.get.bind(query);
    if (name === "v3EconomicEvents") query.get = async () => { eventScans++; return originalGet(); };
    return query;
  };
  const args = { db, settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"), runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" }, maxItems: 1 };
  const missing = fixture();
  missing.v3ReceiptWeeks = []; missing.v3SimulatedWeeklyRuns = []; missing.v3SimulatedWeeklyItems = []; missing.v3SimulatedWeeklyPosted = [];
  await assert.rejects(runSimulatedWeek({ ...args, db: database(missing) }), { code: "V3_WEEK_RECEIPT_COUNT_MISMATCH" });
  assert.strictEqual(missing.v3ReceiptWeeks.length, 0);
  assert.strictEqual(missing.v3SimulatedWeeklyRuns.length, 0);
  state.v3EconomicTasks[0].status = "PENDING";
  await assert.rejects(runSimulatedWeek(args), { code: "V3_WEEK_TASK_INCOMPLETE" });
  assert.strictEqual(state.v3ReceiptWeeks[0].status, "CLOSED");
  assert.strictEqual(state.v3SimulatedWeeklyRuns.length, 0);
  state.v3EconomicTasks[0].status = "DONE";
  assert.strictEqual((await runSimulatedWeek(args)).reason, "MORE_WORK");
  assert.strictEqual(state.v3SimulatedWeeklyRuns[0].stageNextIndex, 1);
  assert.strictEqual(state.v3SimulatedWeeklyPosted.length, 0);
  await assert.rejects(verifySimulatedWeek(args), { code: "V3_WEEK_STAGE_CONFLICT" });
  assert.strictEqual(state.v3SimulatedWeeklyRuns[0].status, "PREPARING");
  state.v3ReceiptWeeks[0].revision++;
  await assert.rejects(runSimulatedWeek(args), { code: "V3_WEEK_RECEIPT_COUNT_MISMATCH" });
  assert.strictEqual(state.v3SimulatedWeeklyRuns[0].stageNextIndex, 1);
  state.v3ReceiptWeeks[0].revision--;
  eventScans = 0;
  assert.strictEqual((await runSimulatedWeek(args)).reason, "MORE_WORK");
  assert.strictEqual(eventScans, 2); // Stage and final verification each scan once.
  assert.strictEqual(state.v3SimulatedWeeklyRuns[0].nextIndex, 1);
  assert.strictEqual((await runSimulatedWeek(args)).reason, "MORE_WORK");
  assert.strictEqual((await runSimulatedWeek(args)).completed, true);
  assert.strictEqual((await runSimulatedWeek(args)).reason, "ALREADY_COMPLETE");
  assert.strictEqual(state.v3SimulatedWeeklyPosted.length, 2);
  assert.strictEqual(state.v3SimulatedWeeklyRuns[0].status, "SIMULATION_COMPLETE");
  assert.deepStrictEqual(state.v3EconomicEvents, events);
  assert.deepStrictEqual(state.wallets, [{ _id: "old", availableFen: 100 }]);
  for (const directEligible of [false, true]) for (const teamEligible of [false, true]) {
    const sample = fixture(), event = sample.v3EconomicEvents[0], order = sample.orders[0];
    const reward = { directEligible }, performance = { teamPerformanceEligible: teamEligible, agentUpgradeEligible: true, directRecruitEligible: false };
    event.packageCode = order.packageCode = "NEW_PACKAGE"; order.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
    event.rewardConfigSnapshot = order.rewardConfigSnapshot = { ...reward };
    event.performanceConfigSnapshot = order.performanceConfigSnapshot = { ...performance };
    Object.assign(order.items[0], { productId: "p", rewardConfigSnapshot: { ...reward }, performanceConfigSnapshot: { ...performance } });
    const evidence = evidenceHash(event, order, []);
    event.performanceConfigSnapshot.agentUpgradeEligible = false;
    assert.notStrictEqual(evidenceHash(event, order, []), evidence);
    event.performanceConfigSnapshot.agentUpgradeEligible = true;
    if (!directEligible) { sample.v3SimulatedDirectSources[0].beneficiaryMemberId = null; sample.v3SimulatedDirectSources[0].amountFen = 0; sample.v3SimulatedDirectRewards = []; }
    if (!teamEligible) { sample.v3SimulatedMarketSources[0].recipients = []; sample.v3SimulatedTeamRewards = []; }
    sample.v3ReceiptWeeks[0].status = "OPEN"; delete sample.v3ReceiptWeeks[0].closedAt;
    sample.v3SimulatedWeeklyRuns = []; sample.v3SimulatedWeeklyItems = []; sample.v3SimulatedWeeklyPosted = [];
    sample.wallets = [{ _id: "old", availableFen: 100 }];
    const configuredArgs = { ...args, db: database(sample) };
    let outcome;
    for (let i = 0; i < 5; i++) { outcome = await runSimulatedWeek(configuredArgs); if (outcome.completed || outcome.reason === "ALREADY_COMPLETE") break; }
    assert.strictEqual(sample.v3SimulatedWeeklyRuns[0].status, "SIMULATION_COMPLETE");
    assert.strictEqual(sample.v3SimulatedWeeklyPosted.length, Number(directEligible) + Number(teamEligible));
    assert(sample.v3SimulatedWeeklyPosted.every((row) => row.fundDomain === "TEST_SIMULATION" && row.isTestData === true));
    assert.deepStrictEqual(sample.wallets, [{ _id: "old", availableFen: 100 }]);
  }
  console.log("V3 simulated weekly full flow tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
