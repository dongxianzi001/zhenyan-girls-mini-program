const assert = require("assert");
const { gradeFixture } = require("../v3-weekly-real-grade-flow/run");
const { database } = require("../v3-weekly-source-scan/run");
const { runV3EconomicWorker } = require("../../cloudfunctions/shared/v3-economic-worker");
const { autoReceiveV3Order } = require("../../cloudfunctions/shared/v3-auto-receipt");
const { runSimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-simulated-coordinator");
async function runFlow(manual) {
  const state = gradeFixture(), received = new Date("2026-10-27T13:00:00Z"), start = new Date("2026-10-20T13:00:00Z");
  const order = state.orders[0]; order.status = "SHIPPED"; delete order.receivedAt;
  order.performanceConfigSnapshot = { agentUpgradeEligible: true, directRecruitEligible: false, teamPerformanceEligible: true };
  state.v3EconomicMembers.forEach((member) => { member.lifetimePerformanceFen = 0; });
  state.v3ReferralCandidates = [{ _id: "V3_CANDIDATE:V3_MEMBER:b", domain: "V3", memberId: "V3_MEMBER:b", referrerMemberId: "V3_MEMBER:p", createdAt: start, updatedAt: start }];
  for (const name of ["v3ReferralRelations", "v3EconomicEvents", "v3EconomicTasks", "v3ReceiptMonths", "v3ReceiptWeeks", "v3LifetimePerformanceSources",
    "v3LifetimeContributions", "v3DirectRecruitQualifications", "v3SimulatedDirectSources", "v3SimulatedDirectRewards", "v3SimulatedNationalSales", "v3SimulatedMarketSources", "v3SimulatedTeamRewards"]) state[name] = [];
  const db = database(state), runtimeContext = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  if (manual) {
    order.openid = "buyer-openid";
    order.shippedAt = new Date(received.getTime() - 3600000);
    await autoReceiveV3Order({ db, orderId: order._id, now: received, runtimeContext,
      actor: { type: "MEMBER", id: "buyer-openid" } });
  }
  const result = await runV3EconomicWorker({ db, runtimeContext, now: received, clock: () => 0 });
  assert.strictEqual(result.receipts.processed, manual ? 0 : 1);
  assert.strictEqual(result.tasks.failed, 0);
  assert.strictEqual(result.tasks.processed, 5);
  assert.strictEqual(state.v3EconomicEvents.length, 1);
  assert.deepStrictEqual(state.v3EconomicEvents[0].ancestorMemberIds, ["V3_MEMBER:p"]);
  assert.strictEqual(state.v3ReceiptWeeks[0].revision, 1);
  assert.strictEqual(state.v3EconomicMembers.find((member) => member.userId === "p").lifetimePerformanceFen, 45000);
  assert.strictEqual(state.v3DirectRecruitQualifications.length, 0);
  const again = await runV3EconomicWorker({ db, runtimeContext, now: received, clock: () => 0 });
  assert.strictEqual(again.receipts.processed, 0); assert.strictEqual(again.tasks.processed, 0);
  const weekly = { db, settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"), runtimeContext, maxItems: 1 };
  let completed;
  for (let i = 0; i < 12; i += 1) {
    completed = await runSimulatedWeek(weekly);
    if (completed.completed) break;
    assert.strictEqual(completed.reason, "MORE_WORK");
  }
  assert.strictEqual(completed.completed, true, JSON.stringify({ manual, completed, runs: state.v3SimulatedWeeklyRuns }));
  assert.strictEqual((await runSimulatedWeek(weekly)).reason, "ALREADY_COMPLETE");
  assert.deepStrictEqual([state.v3SimulatedWeeklyRuns[0].directTotalFen, state.v3SimulatedWeeklyRuns[0].teamTotalFen], [9000, 2250]);
  assert.deepStrictEqual(state.wallets, [{ _id: "old", availableFen: 100 }]);
}
async function main() { await runFlow(false); await runFlow(true); console.log("V3 automatic and member receipt to simulated weekly flow tests passed"); }
main().catch((error) => { console.error(error); process.exitCode = 1; });
