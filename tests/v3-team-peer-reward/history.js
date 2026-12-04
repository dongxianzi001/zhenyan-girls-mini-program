const assert = require("assert");
const { promotionItemHash } = require("../../cloudfunctions/shared/v3-monthly-plan-digest");
const { grantHash } = require("../../cloudfunctions/shared/v3-monthly-promotion-activate");
const { resolveV3GradesAt } = require("../../cloudfunctions/shared/v3-grade-history");
const { calculatePeerEligibility } = require("../../cloudfunctions/shared/v3-peer-eligibility");
const start = new Date("2026-10-10T00:00:00Z"), cutoff = new Date("2026-10-31T16:00:00Z");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" }, month = "2026-11", memberId = "V3_MEMBER:a", runId = `V3_PROMOTION_RUN:${month}`;
const item = { _id: `V3_PROMOTION_ITEM:${month}:0`, domain: "V3", runId, index: 0, memberId, fromLevel: "MEMBER", toLevel: "DISTRICT", lifetimePerformanceFen: 10000000, status: "DONE" };
const grant = { _id: `V3_MANUAL_GRANT:${memberId}:${month}`, domain: "V3", source: "MANUAL", status: "APPLIED", userId: "a", memberId,
  targetLevel: "CITY", effectiveMonth: month, approvedBy: "admin", approvedAt: start, effectiveAt: cutoff };
const state = { v3MonthlyPromotionControl: [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", firstMonth: month, businessStartAt: start,
  receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true, lastCompletedMonth: month }],
  v3MonthlyPromotionRuns: [{ _id: runId, domain: "V3", effectiveMonth: month, effectiveAt: cutoff, status: "COMPLETE", snapshotVerified: true,
    predecessorComplete: true, receiptFenceVerified: true, planCount: 1, nextIndex: 1, itemHashes: [promotionItemHash({ effectiveMonth: month, ...item })],
    manualGrantIds: [grant._id], manualGrantHashes: [grantHash(grant)], manualNextIndex: 1 }],
  v3MonthlyPromotionItems: [item], v3ManualGradeGrants: [grant], v3EconomicMembers: [{ _id: memberId, domain: "V3", userId: "a", identityLevel: "PROVINCE" }],
  v3InitialMemberIdentities: [{ _id: "INITIAL_MEMBER:a", domain: "V3", userId: "a", memberId, type: "INITIAL_MEMBER", level: "MEMBER", createdAt: start, effectiveAt: start }],
  v3GradeEvents: [{ _id: `V3_GRADE_EVENT:AUTO:${month}:0`, domain: "V3", memberId, source: "AUTO", outcome: "APPLIED", countsForCultivation: true,
    fromLevel: "MEMBER", toLevel: "DISTRICT", effectiveAt: cutoff, runId, itemId: item._id },
  { _id: `V3_GRADE_EVENT:${grant._id}`, domain: "V3", memberId, source: "MANUAL", outcome: "APPLIED", countsForCultivation: false,
    fromLevel: "DISTRICT", toLevel: "CITY", effectiveAt: cutoff, grantId: grant._id }] };
const db = { command: { gt: (v) => ({ gt: v }) }, collection(name) { let filter = {}; let limit = 100; const q = { where(f) { filter = f; return q; },
  orderBy() { return q; }, limit(v) { limit = v; return q; }, async get() { return { data: (state[name] || []).filter((row) => Object.entries(filter).every(([k, v]) => v && v.gt ? row[k] > v.gt : row[k] === v))
    .sort((a, b) => a._id < b._id ? -1 : 1).slice(0, limit) }; } }; return q; } };
async function main() {
  const args = { db, memberIds: [memberId], at: cutoff, runtimeContext: ctx };
  const before = await resolveV3GradesAt({ ...args, at: new Date(cutoff.getTime() - 1) });
  assert.strictEqual(before[0].level, "MEMBER");
  const at = await resolveV3GradesAt(args);
  assert.strictEqual(at[0].level, "CITY"); assert.strictEqual(at[0].source, "MANUAL"); assert.strictEqual(at[0].grantId, grant._id);
  assert.strictEqual(Object.hasOwn(at[0], "appliedManualEffectiveDates"), false);
  const beforeWithHistory = await resolveV3GradesAt({ ...args, at: new Date(cutoff.getTime() - 1), includeManualHistory: true });
  assert.deepStrictEqual(beforeWithHistory[0].appliedManualEffectiveDates, []);
  const withHistory = await resolveV3GradesAt({ ...args, includeManualHistory: true });
  assert.deepStrictEqual(withHistory[0].appliedManualEffectiveDates, [cutoff]);
  const parentId = "V3_MEMBER:p";
  const parentGrant = { ...grant, _id: `V3_MANUAL_GRANT:${parentId}:${month}`, userId: "p", memberId: parentId };
  state.v3EconomicMembers.push({ _id: parentId, domain: "V3", userId: "p" });
  state.v3InitialMemberIdentities.push({ _id: "INITIAL_MEMBER:p", domain: "V3", userId: "p", memberId: parentId,
    type: "INITIAL_MEMBER", level: "MEMBER", createdAt: start, effectiveAt: start });
  state.v3ManualGradeGrants.push(parentGrant);
  state.v3MonthlyPromotionRuns[0].manualGrantIds.push(parentGrant._id);
  state.v3MonthlyPromotionRuns[0].manualGrantHashes.push(grantHash(parentGrant));
  state.v3MonthlyPromotionRuns[0].manualNextIndex = 2;
  state.v3GradeEvents.push({ _id: `V3_GRADE_EVENT:${parentGrant._id}`, domain: "V3", memberId: parentId,
    source: "MANUAL", outcome: "APPLIED", countsForCultivation: false, fromLevel: "MEMBER", toLevel: "CITY",
    effectiveAt: cutoff, grantId: parentGrant._id });
  const [childGrade, parentGrade] = await resolveV3GradesAt({ ...args, memberIds: [memberId, parentId], includeManualHistory: true });
  const team = { id: "TEAM:TEST", type: "TEAM", status: "TEAM_POSTED", domain: "V3", fundDomain: "FORMAL", isTestData: false,
    beneficiaryMemberId: memberId, directParentMemberId: parentId, amountFen: 3, receivedAt: start, postedAt: cutoff };
  const peerArgs = { team, parentMemberId: parentId, childGrade, parentGrade };
  assert.throws(() => calculatePeerEligibility(peerArgs), { code: "V3_PEER_MANUAL_CROSS_PERIOD_UNRESOLVED" });
  assert.strictEqual(calculatePeerEligibility({ ...peerArgs, team: { ...team, receivedAt: cutoff } }).amountFen, 2);
  await assert.rejects(resolveV3GradesAt({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(resolveV3GradesAt({ ...args, memberIds: [memberId, memberId] }), { code: "V3_GRADE_MEMBER_INVALID" });
  state.v3MonthlyPromotionItems[0].lifetimePerformanceFen += 1;
  await assert.rejects(resolveV3GradesAt(args), { code: "V3_GRADE_HISTORY_UNVERIFIED" });
  state.v3MonthlyPromotionItems[0].lifetimePerformanceFen -= 1;
  state.v3ManualGradeGrants[0].targetLevel = "PROVINCE";
  await assert.rejects(resolveV3GradesAt(args), { code: "V3_GRADE_HISTORY_UNVERIFIED" });
  state.v3ManualGradeGrants[0].targetLevel = "CITY";
  state.v3MonthlyPromotionRuns[0].status = "APPLYING";
  await assert.rejects(resolveV3GradesAt(args), { code: "V3_GRADE_MONTH_INCOMPLETE" });
  console.log("V3 grade history tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
