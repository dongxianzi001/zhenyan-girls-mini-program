const assert = require("assert");
const { applyMonthlyPromotionItem } = require("../../cloudfunctions/shared/v3-monthly-promotion-apply");
const { promotionItemHash } = require("../../cloudfunctions/shared/v3-monthly-plan-digest");
const cutoff = new Date("2026-10-31T16:00:00Z");
const before = new Date("2026-10-10T00:00:00Z");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const runId = "V3_PROMOTION_RUN:2026-11";
function seed() { return {
  v3MonthlyPromotionRuns: [{ _id: runId, domain: "V3", effectiveMonth: "2026-11", effectiveAt: cutoff, status: "APPLYING",
    snapshotVerified: true, predecessorComplete: true, receiptFenceVerified: true, planCount: 2, nextIndex: 0, manualNextIndex: 0,
    itemHashes: ["a", "b"].map((userId, index) => promotionItemHash({ effectiveMonth: "2026-11", index, memberId: `V3_MEMBER:${userId}`, fromLevel: "MEMBER", toLevel: "DISTRICT", lifetimePerformanceFen: 10000000 })) }],
  v3MonthlyPromotionItems: ["a", "b"].map((userId, index) => ({ _id: `V3_PROMOTION_ITEM:2026-11:${index}`, domain: "V3", runId,
    index, memberId: `V3_MEMBER:${userId}`, fromLevel: "MEMBER", toLevel: "DISTRICT", lifetimePerformanceFen: 10000000, status: "PENDING" })),
  v3EconomicMembers: ["a", "b"].map((userId) => ({ _id: `V3_MEMBER:${userId}`, userId, domain: "V3", identityLevel: "MEMBER" })),
  v3InitialMemberIdentities: ["a", "b"].map((userId) => ({ _id: `INITIAL_MEMBER:${userId}`, domain: "V3", userId,
    memberId: `V3_MEMBER:${userId}`, type: "INITIAL_MEMBER", level: "MEMBER", createdAt: before, effectiveAt: before })),
  v3MonthlyPromotionControl: [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", activeMonth: "2026-11", receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true }],
  v3GradeEvents: [], wallets: [{ _id: "old", availableFen: 42 }] }; }
function database(initial, failCollection) {
  let state = structuredClone(initial);
  return { serverDate: () => cutoff, data: () => structuredClone(state), async runTransaction(fn) {
    const copy = structuredClone(state);
    const tx = { collection(name) { return {
      where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: copy[name].filter((row) => row._id === _id) }) }) }),
      doc: (_id) => ({ update: async ({ data }) => { if (name === failCollection) throw new Error("write failed"); Object.assign(copy[name].find((row) => row._id === _id), data); } }),
      add: async ({ data }) => { if (name === failCollection) throw new Error("write failed"); copy[name].push(data); }
    }; } };
    const result = await fn(tx); state = copy; return { result };
  } };
}
async function main() {
  const db = database(seed()); const args = { db, effectiveMonth: "2026-11", now: cutoff, runtimeContext: context };
  await assert.rejects(applyMonthlyPromotionItem({ ...args, runtimeContext: {}, index: 0 }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(applyMonthlyPromotionItem({ ...args, now: before, index: 0 }), { code: "V3_MONTH_APPLY_INVALID" });
  await assert.rejects(applyMonthlyPromotionItem({ ...args, index: 1 }), { code: "V3_MONTH_APPLY_OUT_OF_ORDER" });
  assert.strictEqual((await applyMonthlyPromotionItem({ ...args, index: 0 })).applied, true);
  assert.strictEqual(db.data().v3EconomicMembers[0].identityLevel, "DISTRICT");
  assert.strictEqual(db.data().v3GradeEvents[0].countsForCultivation, true);
  assert.strictEqual((await applyMonthlyPromotionItem({ ...args, index: 0 })).reason, "ALREADY_APPLIED");
  assert.strictEqual((await applyMonthlyPromotionItem({ ...args, index: 1 })).applied, true);
  assert.strictEqual(db.data().v3MonthlyPromotionRuns[0].nextIndex, 2);
  assert.deepStrictEqual(db.data().wallets, [{ _id: "old", availableFen: 42 }]);
  const completed = db.data(); completed.v3MonthlyPromotionRuns[0].status = "COMPLETE";
  completed.v3MonthlyPromotionControl[0].lastCompletedMonth = "2026-11";
  assert.strictEqual((await applyMonthlyPromotionItem({ ...args, db: database(completed), index: 1 })).reason, "ALREADY_APPLIED");
  const failureDb = database(seed(), "v3GradeEvents");
  await assert.rejects(applyMonthlyPromotionItem({ ...args, db: failureDb, index: 0 }), /write failed/);
  assert.deepStrictEqual(failureDb.data(), seed());
  const changed = seed(); changed.v3EconomicMembers[0].identityLevel = "CITY";
  await assert.rejects(applyMonthlyPromotionItem({ ...args, db: database(changed), index: 0 }), { code: "V3_MONTH_MEMBER_CHANGED" });
  const unverified = seed(); unverified.v3MonthlyPromotionRuns[0].snapshotVerified = false;
  await assert.rejects(applyMonthlyPromotionItem({ ...args, db: database(unverified), index: 0 }), { code: "V3_MONTH_RUN_INVALID" });
  const tampered = seed(); tampered.v3MonthlyPromotionItems[0].memberId = "V3_MEMBER:b";
  await assert.rejects(applyMonthlyPromotionItem({ ...args, db: database(tampered), index: 0 }), { code: "V3_MONTH_PLAN_ITEM_MISMATCH" });
  console.log("V3 monthly promotion apply tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
