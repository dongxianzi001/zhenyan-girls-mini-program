const assert = require("assert");
const { fixture, database } = require("../v3-weekly-source-scan/run");
// The source-scan unit fixture uses a grade stub. Reload its modules so this
// integration test exercises the real historical grade resolver instead.
for (const name of ["v3-weekly-source-scan", "v3-simulated-markets"]) delete require.cache[require.resolve(`../../cloudfunctions/shared/${name}`)];
const { grantHash } = require("../../cloudfunctions/shared/v3-monthly-promotion-activate");
const { runSimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-simulated-coordinator");
function gradeFixture() {
  const state = fixture(), start = new Date("2026-09-15T00:00:00Z"), effective = new Date("2026-09-30T16:00:00Z");
  const grant = { _id: "V3_MANUAL_GRANT:V3_MEMBER:p:2026-10", domain: "V3", source: "MANUAL", status: "APPLIED", userId: "p", memberId: "V3_MEMBER:p",
    targetLevel: "CITY", effectiveMonth: "2026-10", approvedBy: "synthetic-admin", approvedAt: start, effectiveAt: effective };
  state.v3MonthlyPromotionControl = [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", firstMonth: "2026-10", businessStartAt: start,
    receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true, lastCompletedMonth: "2026-10" }];
  state.v3MonthlyPromotionRuns = [{ _id: "V3_PROMOTION_RUN:2026-10", domain: "V3", effectiveMonth: "2026-10", effectiveAt: effective, status: "COMPLETE",
    snapshotVerified: true, predecessorComplete: true, receiptFenceVerified: true, planCount: 0, nextIndex: 0, itemHashes: [],
    manualGrantIds: [grant._id], manualGrantHashes: [grantHash(grant)], manualNextIndex: 1 }];
  state.v3ManualGradeGrants = [grant]; state.v3MonthlyPromotionItems = [];
  state.v3EconomicMembers = ["b", "p"].map((userId) => ({ _id: `V3_MEMBER:${userId}`, domain: "V3", userId, identityLevel: userId === "p" ? "CITY" : "MEMBER" }));
  state.v3InitialMemberIdentities = ["b", "p"].map((userId) => ({ _id: `INITIAL_MEMBER:${userId}`, domain: "V3", userId, memberId: `V3_MEMBER:${userId}`,
    type: "INITIAL_MEMBER", level: "MEMBER", createdAt: start, effectiveAt: start }));
  state.v3GradeEvents = [{ _id: `V3_GRADE_EVENT:${grant._id}`, domain: "V3", memberId: "V3_MEMBER:p", source: "MANUAL", outcome: "APPLIED",
    countsForCultivation: false, fromLevel: "MEMBER", toLevel: "CITY", effectiveAt: effective, grantId: grant._id }];
  state.v3ReceiptWeeks[0].status = "OPEN"; delete state.v3ReceiptWeeks[0].closedAt;
  state.v3SimulatedWeeklyRuns = []; state.v3SimulatedWeeklyItems = []; state.v3SimulatedWeeklyPosted = [];
  state.wallets = [{ _id: "old", availableFen: 100 }];
  return state;
}
async function main() {
  const state = gradeFixture();
  const db = database(state), args = { db, settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"), runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" }, maxItems: 1 };
  state.v3MonthlyPromotionRuns[0].status = "APPLYING";
  await assert.rejects(runSimulatedWeek(args), { code: "V3_GRADE_MONTH_INCOMPLETE" });
  assert.strictEqual(state.v3SimulatedWeeklyRuns.length, 0);
  state.v3MonthlyPromotionRuns[0].status = "COMPLETE";
  assert.strictEqual((await runSimulatedWeek(args)).reason, "MORE_WORK");
  assert.strictEqual(state.v3SimulatedWeeklyRuns[0].stageNextIndex, 1);
  assert.strictEqual(state.v3SimulatedWeeklyPosted.length, 0);
  assert.strictEqual((await runSimulatedWeek(args)).reason, "MORE_WORK");
  assert.strictEqual((await runSimulatedWeek(args)).reason, "MORE_WORK");
  assert.strictEqual((await runSimulatedWeek(args)).completed, true);
  assert.strictEqual((await runSimulatedWeek(args)).reason, "ALREADY_COMPLETE");
  assert.deepStrictEqual([state.v3SimulatedWeeklyRuns[0].directTotalFen, state.v3SimulatedWeeklyRuns[0].teamTotalFen], [9000, 2250]);
  assert.deepStrictEqual(state.wallets, [{ _id: "old", availableFen: 100 }]);
  console.log("V3 weekly flow with real grade history tests passed");
}
if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
module.exports = { gradeFixture };
