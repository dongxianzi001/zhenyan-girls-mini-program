const assert = require("assert");
const { stageMonthlyPromotionPlan } = require("../../cloudfunctions/shared/v3-monthly-promotion-stage");
const { applyMonthlyPromotionItem } = require("../../cloudfunctions/shared/v3-monthly-promotion-apply");
const cutoff = new Date("2026-10-31T16:00:00Z");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const preview = { effectiveMonth: "2026-11", effectiveAt: cutoff, snapshotDigest: "a".repeat(64), sourceSummary: { effectiveMonth: "2026-11" },
  promotions: ["a", "b"].map((id) => ({ memberId: `V3_MEMBER:${id}`, fromLevel: "MEMBER", toLevel: "DISTRICT", lifetimePerformanceFen: 10000000, effectiveAt: cutoff })) };
function database() {
  let state = { v3MonthlyPromotionRuns: [], v3MonthlyPromotionItems: [] }; let failItem = false;
  return { serverDate: () => cutoff, data: () => structuredClone(state), failNextItem() { failItem = true; }, async runTransaction(fn) {
    const copy = structuredClone(state); const tx = { collection(name) { return {
      where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: (copy[name] || []).filter((item) => item._id === _id) }) }) }),
      add: async ({ data }) => { if (name === "v3MonthlyPromotionItems" && data.index === 1 && failItem) { failItem = false; throw new Error("write failed"); }
        if (copy[name].some((item) => item._id === data._id)) throw new Error("duplicate"); copy[name].push(data); }
    }; } };
    const result = await fn(tx); state = copy; return result === undefined ? undefined : { result };
  } };
}
async function main() {
  const db = database(); const args = { db, preview, now: cutoff, runtimeContext: context };
  await assert.rejects(stageMonthlyPromotionPlan({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  db.failNextItem();
  await assert.rejects(stageMonthlyPromotionPlan(args), /write failed/);
  assert.strictEqual(db.data().v3MonthlyPromotionRuns[0].status, "PREPARING");
  assert.strictEqual(db.data().v3MonthlyPromotionItems.length, 1);
  assert.strictEqual((await stageMonthlyPromotionPlan(args)).itemCount, 2);
  const completed = db.data();
  await stageMonthlyPromotionPlan(args);
  assert.deepStrictEqual(db.data(), completed);
  assert.strictEqual(completed.v3MonthlyPromotionRuns[0].snapshotVerified, false);
  await assert.rejects(applyMonthlyPromotionItem({ db, effectiveMonth: "2026-11", index: 0, now: cutoff, runtimeContext: context }), { code: "V3_MONTH_RUN_INVALID" });
  const changed = structuredClone(preview); changed.promotions[0].lifetimePerformanceFen += 1;
  await assert.rejects(stageMonthlyPromotionPlan({ ...args, preview: changed }), { code: "V3_MONTH_STAGE_CONFLICT" });
  const changedSnapshot = structuredClone(preview); changedSnapshot.snapshotDigest = "b".repeat(64);
  await assert.rejects(stageMonthlyPromotionPlan({ ...args, preview: changedSnapshot }), { code: "V3_MONTH_STAGE_CONFLICT" });
  console.log("V3 monthly promotion stage tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
