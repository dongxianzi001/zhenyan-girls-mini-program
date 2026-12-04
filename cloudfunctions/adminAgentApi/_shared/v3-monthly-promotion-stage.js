// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { isFormalOrderRuntime, matchesFundDomain } = require("./v3-formal-order-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { monthStart } = require("./v3-manual-grant");
const { promotionItemHash } = require("./v3-monthly-plan-digest");
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(tx, collection, id) { return (await tx.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null; }
async function transact(db, execute, step) {
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: `${step}-recheck` });
  }
  return result && result.result !== undefined ? result.result : result;
}

// Internal only. Preview must be produced by the trusted server-side reader,
// never by a client. This stages PENDING items only; it cannot activate them.
async function stageMonthlyPromotionPlan({ db, preview, now = new Date(), runtimeContext = {}, formal = false }) {
  if (formal ? !isFormalOrderRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (!matchesFundDomain(preview, formal) || (formal && preview.domain !== "V3")
    || !Array.isArray(preview.promotions) || !/^[a-f0-9]{64}$/.test(preview.snapshotDigest || "")) fail("V3_MONTH_PREVIEW_INVALID");
  const fund = formal ? { fundDomain: "FORMAL", isTestData: false } : {};
  const month = preview.effectiveMonth; const effectiveAt = monthStart(month);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now < effectiveAt
    || !(preview.effectiveAt instanceof Date) || preview.effectiveAt.getTime() !== effectiveAt.getTime()
    || !preview.sourceSummary || preview.sourceSummary.effectiveMonth !== month || preview.promotions.length > 5000) fail("V3_MONTH_PREVIEW_INVALID");
  const runId = `V3_PROMOTION_RUN:${month}`;
  const items = preview.promotions.map((item, index) => {
    if (!item || !(item.effectiveAt instanceof Date) || item.effectiveAt.getTime() !== effectiveAt.getTime()) fail("V3_MONTH_PLAN_ITEM_INVALID");
    const row = { ...fund, _id: `V3_PROMOTION_ITEM:${month}:${index}`, domain: "V3", runId, index,
      memberId: item.memberId, fromLevel: item.fromLevel, toLevel: item.toLevel,
      lifetimePerformanceFen: item.lifetimePerformanceFen, status: "PENDING" };
    return { row, hash: promotionItemHash(Object.assign({ effectiveMonth: month }, row)) };
  });
  const hashes = items.map((item) => item.hash);
  const sameRun = (run) => matchesFundDomain(run, formal) && run.domain === "V3" && run.effectiveMonth === month && run.status === "PREPARING"
    && run.snapshotDigest === preview.snapshotDigest && run.planCount === items.length && run.nextIndex === 0
    && run.snapshotVerified === false && Array.isArray(run.itemHashes) && JSON.stringify(run.itemHashes) === JSON.stringify(hashes)
    && run.effectiveAt instanceof Date && run.effectiveAt.getTime() === effectiveAt.getTime();
  await transact(db, async (tx) => {
    const existing = await find(tx, "v3MonthlyPromotionRuns", runId);
    if (existing) { if (!sameRun(existing)) fail("V3_MONTH_STAGE_CONFLICT"); return { created: false }; }
    await tx.collection("v3MonthlyPromotionRuns").add({ data: { ...fund, _id: runId, domain: "V3", effectiveMonth: month,
      effectiveAt, status: "PREPARING", snapshotDigest: preview.snapshotDigest, snapshotVerified: false,
      predecessorComplete: false, receiptFenceVerified: false, itemHashes: hashes, planCount: items.length,
      nextIndex: 0, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
    return { created: true };
  }, "v3-month-stage-run");
  for (const item of items) {
    await transact(db, async (tx) => {
      const run = await find(tx, "v3MonthlyPromotionRuns", runId);
      if (!sameRun(run)) fail("V3_MONTH_STAGE_CONFLICT");
      const existing = await find(tx, "v3MonthlyPromotionItems", item.row._id);
      if (existing) {
        if (!matchesFundDomain(existing, formal) || existing.domain !== "V3" || existing.runId !== runId || existing.index !== item.row.index || existing.status !== "PENDING"
          || promotionItemHash(Object.assign({ effectiveMonth: month }, existing)) !== item.hash) fail("V3_MONTH_STAGE_CONFLICT");
        return { created: false };
      }
      await tx.collection("v3MonthlyPromotionItems").add({ data: Object.assign({}, item.row, { createdAt: db.serverDate() }) });
      return { created: true };
    }, "v3-month-stage-item");
  }
  return { runId, status: "PREPARING", itemCount: items.length, snapshotDigest: preview.snapshotDigest };
}
module.exports = { stageMonthlyPromotionPlan };
