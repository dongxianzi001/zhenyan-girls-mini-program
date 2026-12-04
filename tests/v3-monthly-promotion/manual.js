const assert = require("assert");
const { grantHash } = require("../../cloudfunctions/shared/v3-monthly-promotion-activate");
const { applyMonthlyManualGrant } = require("../../cloudfunctions/shared/v3-monthly-manual-apply");
const cutoff = new Date("2026-10-31T16:00:00Z"); const before = new Date("2026-10-20T00:00:00Z");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" }; const month = "2026-11";
function seed() {
  const grants = ["a", "b"].map((userId) => ({ _id: `V3_MANUAL_GRANT:V3_MEMBER:${userId}:${month}`, domain: "V3", source: "MANUAL",
    status: "APPROVED", userId, memberId: `V3_MEMBER:${userId}`, targetLevel: "CITY", effectiveMonth: month,
    approvedBy: "admin", approvedAt: before, effectiveAt: cutoff }));
  return { v3MonthlyPromotionRuns: [{ _id: `V3_PROMOTION_RUN:${month}`, domain: "V3", effectiveMonth: month, effectiveAt: cutoff,
    status: "APPLYING", snapshotVerified: true, predecessorComplete: true, receiptFenceVerified: true, planCount: 1, nextIndex: 1,
    manualGrantIds: grants.map((x) => x._id), manualGrantHashes: grants.map(grantHash), manualNextIndex: 0 }],
  v3MonthlyPromotionControl: [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", activeMonth: month, receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true }], v3ManualGradeGrants: grants,
  v3EconomicMembers: ["a", "b"].map((userId) => ({ _id: `V3_MEMBER:${userId}`, domain: "V3", userId, identityLevel: userId === "a" ? "DISTRICT" : "PROVINCE", identityLevelSince: cutoff })),
  v3InitialMemberIdentities: ["a", "b"].map((userId) => ({ _id: `INITIAL_MEMBER:${userId}`, domain: "V3", userId,
    memberId: `V3_MEMBER:${userId}`, type: "INITIAL_MEMBER", level: "MEMBER", createdAt: before, effectiveAt: before })),
  v3GradeEvents: [], wallets: [{ _id: "old", availableFen: 88 }] };
}
function database(initial, failCollection) { let state = structuredClone(initial); return { serverDate: () => cutoff, data: () => structuredClone(state),
  async runTransaction(fn) { const copy = structuredClone(state); const tx = { collection(name) { return {
    where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: (copy[name] || []).filter((row) => row._id === _id) }) }) }),
    doc: (_id) => ({ update: async ({ data }) => { if (name === failCollection) throw new Error("write failed"); Object.assign(copy[name].find((row) => row._id === _id), data); } }),
    add: async ({ data }) => { if (name === failCollection) throw new Error("write failed"); copy[name].push(data); }
  }; } }; const result = await fn(tx); state = copy; return { result }; } }; }
async function main() {
  const db = database(seed()); const args = { db, effectiveMonth: month, now: cutoff, runtimeContext: context };
  await assert.rejects(applyMonthlyManualGrant({ ...args, runtimeContext: {}, index: 0 }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(applyMonthlyManualGrant({ ...args, index: 1 }), { code: "V3_MONTH_APPLY_OUT_OF_ORDER" });
  const early = seed(); early.v3MonthlyPromotionRuns[0].nextIndex = 0;
  await assert.rejects(applyMonthlyManualGrant({ ...args, db: database(early), index: 0 }), { code: "V3_MONTH_RUN_INVALID" });
  const tampered = seed(); tampered.v3ManualGradeGrants[0].targetLevel = "PROVINCE";
  await assert.rejects(applyMonthlyManualGrant({ ...args, db: database(tampered), index: 0 }), { code: "V3_MONTH_MANUAL_MISMATCH" });
  const failureDb = database(seed(), "v3GradeEvents");
  await assert.rejects(applyMonthlyManualGrant({ ...args, db: failureDb, index: 0 }), /write failed/);
  assert.deepStrictEqual(failureDb.data(), seed());
  assert.strictEqual((await applyMonthlyManualGrant({ ...args, index: 0 })).outcome, "APPLIED");
  assert.strictEqual(db.data().v3EconomicMembers[0].identityLevel, "CITY");
  assert.strictEqual(db.data().v3GradeEvents[0].countsForCultivation, false);
  assert.strictEqual(db.data().v3GradeEvents[0].fromLevel, "DISTRICT");
  assert.strictEqual((await applyMonthlyManualGrant({ ...args, index: 0 })).reason, "ALREADY_PROCESSED");
  assert.strictEqual((await applyMonthlyManualGrant({ ...args, index: 1 })).outcome, "SUPERSEDED");
  assert.strictEqual(db.data().v3EconomicMembers[1].identityLevel, "PROVINCE");
  assert.deepStrictEqual(db.data().wallets, [{ _id: "old", availableFen: 88 }]);
  console.log("V3 monthly manual grant tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
