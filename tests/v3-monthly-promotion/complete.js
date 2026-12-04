const assert = require("assert");
const { promotionItemHash } = require("../../cloudfunctions/shared/v3-monthly-plan-digest");
const { grantHash } = require("../../cloudfunctions/shared/v3-monthly-promotion-activate");
const { completeMonthlyPromotionRun } = require("../../cloudfunctions/shared/v3-monthly-promotion-complete");
const cutoff = new Date("2026-10-31T16:00:00Z"); const before = new Date("2026-10-20T00:00:00Z");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" }; const month = "2026-11"; const runId = `V3_PROMOTION_RUN:${month}`;
function seed() {
  const item = { _id: `V3_PROMOTION_ITEM:${month}:0`, domain: "V3", runId, index: 0, memberId: "V3_MEMBER:a",
    fromLevel: "MEMBER", toLevel: "DISTRICT", lifetimePerformanceFen: 10000000, status: "DONE" };
  const grant = { _id: `V3_MANUAL_GRANT:V3_MEMBER:b:${month}`, domain: "V3", source: "MANUAL", status: "APPLIED", userId: "b",
    memberId: "V3_MEMBER:b", targetLevel: "CITY", effectiveMonth: month, approvedBy: "admin", approvedAt: before, effectiveAt: cutoff };
  return { v3MonthlyPromotionRuns: [{ _id: runId, domain: "V3", effectiveMonth: month, effectiveAt: cutoff, status: "APPLYING",
    snapshotDigest: "a".repeat(64), snapshotVerified: true, predecessorComplete: true, receiptFenceVerified: true, planCount: 1, nextIndex: 1,
    itemHashes: [promotionItemHash({ effectiveMonth: month, ...item })], manualGrantIds: [grant._id], manualGrantHashes: [grantHash(grant)], manualNextIndex: 1 }],
  v3MonthlyPromotionControl: [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", activeMonth: month, firstMonth: month, lastCompletedMonth: null,
    receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true }],
  v3MonthlyPromotionItems: [item], v3ManualGradeGrants: [grant], v3GradeEvents: [
    { _id: `V3_GRADE_EVENT:AUTO:${month}:0`, domain: "V3", source: "AUTO", outcome: "APPLIED", countsForCultivation: true,
      memberId: item.memberId, fromLevel: item.fromLevel, toLevel: item.toLevel, runId, itemId: item._id, effectiveAt: cutoff },
    { _id: `V3_GRADE_EVENT:${grant._id}`, domain: "V3", source: "MANUAL", outcome: "APPLIED", countsForCultivation: false,
      memberId: grant.memberId, grantId: grant._id, fromLevel: "MEMBER", toLevel: "CITY", effectiveAt: cutoff }
  ] };
}
function database(initial, failControl) { let state = structuredClone(initial); return { serverDate: () => cutoff, data: () => structuredClone(state),
  collection(name) { return collection(state, name); }, async runTransaction(fn) { const copy = structuredClone(state);
    const result = await fn({ collection: (name) => collection(copy, name, failControl) }); state = copy; return { result }; } }; }
function collection(state, name, failControl) { let where = {}; const c = { where(value) { where = value; return c; }, limit() { return c; },
  async get() { return { data: (state[name] || []).filter((row) => Object.entries(where).every(([k, v]) => row[k] === v)) }; },
  doc(id) { return { async update({ data }) { if (failControl && name === "v3MonthlyPromotionControl") throw new Error("write failed");
    Object.assign(state[name].find((row) => row._id === id), data); } }; } }; return c; }
async function main() {
  const db = database(seed()); const args = { db, effectiveMonth: month, now: cutoff, runtimeContext: ctx };
  await assert.rejects(completeMonthlyPromotionRun({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  const pending = seed(); pending.v3MonthlyPromotionRuns[0].manualNextIndex = 0;
  await assert.rejects(completeMonthlyPromotionRun({ ...args, db: database(pending) }), { code: "V3_MONTH_RUN_INCOMPLETE" });
  const missing = seed(); missing.v3GradeEvents.pop();
  await assert.rejects(completeMonthlyPromotionRun({ ...args, db: database(missing) }), { code: "V3_MONTH_AUDIT_INCONSISTENT" });
  const gap = seed(); gap.v3MonthlyPromotionControl[0].firstMonth = "2026-10";
  await assert.rejects(completeMonthlyPromotionRun({ ...args, db: database(gap) }), { code: "V3_MONTH_CONTROL_NOT_READY" });
  const failDb = database(seed(), true); await assert.rejects(completeMonthlyPromotionRun({ ...args, db: failDb }), /write failed/);
  assert.deepStrictEqual(failDb.data(), seed());
  assert.strictEqual((await completeMonthlyPromotionRun(args)).completed, true);
  assert.strictEqual(db.data().v3MonthlyPromotionRuns[0].status, "COMPLETE");
  assert.strictEqual(db.data().v3MonthlyPromotionControl[0].lastCompletedMonth, month);
  assert.strictEqual(db.data().v3MonthlyPromotionControl[0].activeMonth, null);
  assert.strictEqual((await completeMonthlyPromotionRun(args)).reason, "ALREADY_COMPLETE");
  console.log("V3 monthly promotion completion tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
