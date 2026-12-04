// Exercises PEER against a completed simulated weekly batch and real grade history.
const assert = require("assert");
const { gradeFixture } = require("../v3-weekly-real-grade-flow/run");
const { database } = require("../v3-weekly-source-scan/run");
const { grantHash } = require("../../cloudfunctions/shared/v3-monthly-promotion-activate");
const { runSimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-simulated-coordinator");
const { processSimulatedPeerBatch } = require("../../cloudfunctions/shared/v3-simulated-peer-batch");

async function main() {
  const state = gradeFixture();
  const child = state.v3EconomicMembers.find((row) => row.userId === "p");
  const parentId = "V3_MEMBER:g";
  child.referrerMemberId = parentId;
  state.v3EconomicEvents[0].ancestorMemberIds.push(parentId);
  state.v3EconomicMembers.push({ _id: parentId, domain: "V3", userId: "g", identityLevel: "CITY" });
  const initial = state.v3InitialMemberIdentities.find((row) => row.userId === "p");
  state.v3InitialMemberIdentities.push({ ...initial, _id: "INITIAL_MEMBER:g", userId: "g", memberId: parentId });
  const existingGrant = state.v3ManualGradeGrants[0];
  const grant = { ...existingGrant, _id: "V3_MANUAL_GRANT:V3_MEMBER:g:2026-10", userId: "g", memberId: parentId };
  state.v3ManualGradeGrants.push(grant);
  state.v3MonthlyPromotionRuns[0].manualGrantIds.push(grant._id);
  state.v3MonthlyPromotionRuns[0].manualGrantHashes.push(grantHash(grant));
  state.v3MonthlyPromotionRuns[0].manualNextIndex++;
  state.v3GradeEvents.push({ ...state.v3GradeEvents[0], _id: `V3_GRADE_EVENT:${grant._id}`, memberId: parentId, grantId: grant._id });
  state.v3ReferralRelations = [{ _id: `V3_RELATION:${child._id}`, domain: "V3", memberId: child._id, referrerMemberId: parentId, boundAt: initial.createdAt }];
  state.v3SimulatedPeerRewards = [];
  state.v3SimulatedPeerProgress = [];
  const db = database(state), runtimeContext = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  const args = { db, settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"), runtimeContext, maxItems: 1 };
  for (let i = 0; i < 8; i++) if ((await runSimulatedWeek(args)).completed) break;
  assert.equal(state.v3SimulatedWeeklyRuns[0].status, "SIMULATION_COMPLETE");
  assert.equal(state.v3SimulatedWeeklyRuns[0].teamTotalFen, 2250);
  for (let i = 0; i < 4; i++) if ((await processSimulatedPeerBatch(args)).completed) break;
  assert.equal(state.v3SimulatedPeerProgress[0].status, "COMPLETE");
  assert.equal(state.v3SimulatedPeerRewards.length, 1);
  assert.equal(state.v3SimulatedPeerRewards[0].beneficiaryMemberId, parentId);
  assert.equal(state.v3SimulatedPeerRewards[0].amountFen, 1125);
  assert.equal(state.v3SimulatedPeerRewards[0].fundDomain, "TEST_SIMULATION");
  assert.deepStrictEqual(state.wallets, [{ _id: "old", availableFen: 100 }]);
  await processSimulatedPeerBatch(args);
  assert.equal(state.v3SimulatedPeerRewards.length, 1);
  console.log("Simulated weekly TEAM to PEER with real grade history: PASS");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
