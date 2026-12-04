const assert = require("assert");
const { assertV3GradeSettlementReady } = require("../../cloudfunctions/shared/v3-grade-settlement-gate");
const start = new Date("2026-10-10T00:00:00Z"); const cutoff = new Date("2026-10-31T16:00:00Z");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
function seed() { return { v3MonthlyPromotionControl: [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", firstMonth: "2026-11", businessStartAt: start,
  receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true, lastCompletedMonth: null }], v3MonthlyPromotionRuns: [] }; }
function database(data) { return { collection(name) { let filter = {}; const c = { where(q) { filter = q; return c; }, limit() { return c; },
  async get() { return { data: (data[name] || []).filter((row) => row._id === filter._id) }; } }; return c; } }; }
async function main() {
  const state = seed(); const args = { db: database(state), at: start, runtimeContext: ctx };
  assert.strictEqual((await assertV3GradeSettlementReady(args)).reason, "INITIAL_BUSINESS_MONTH");
  await assert.rejects(assertV3GradeSettlementReady({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(assertV3GradeSettlementReady({ ...args, at: new Date(start.getTime() - 1) }), { code: "V3_GRADE_BEFORE_BUSINESS_START" });
  await assert.rejects(assertV3GradeSettlementReady({ ...args, at: cutoff }), { code: "V3_GRADE_MONTH_INCOMPLETE" });
  state.v3MonthlyPromotionControl[0].lastCompletedMonth = "2026-11";
  state.v3MonthlyPromotionRuns.push({ _id: "V3_PROMOTION_RUN:2026-11", domain: "V3", effectiveMonth: "2026-11", effectiveAt: cutoff,
    status: "COMPLETE", snapshotVerified: true, predecessorComplete: true, receiptFenceVerified: true, planCount: 1, nextIndex: 1,
    manualGrantIds: ["g"], manualGrantHashes: ["h"], manualNextIndex: 1 });
  assert.strictEqual((await assertV3GradeSettlementReady({ ...args, at: cutoff })).reason, "MONTH_COMPLETE");
  state.v3MonthlyPromotionRuns[0].manualNextIndex = 0;
  await assert.rejects(assertV3GradeSettlementReady({ ...args, at: cutoff }), { code: "V3_GRADE_MONTH_INCOMPLETE" });
  state.v3MonthlyPromotionRuns[0].manualNextIndex = 1;
  state.v3MonthlyPromotionControl[0].previousInstancesDrained = false;
  await assert.rejects(assertV3GradeSettlementReady({ ...args, at: cutoff }), { code: "V3_GRADE_CONTROL_NOT_READY" });
  console.log("V3 grade settlement gate tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
