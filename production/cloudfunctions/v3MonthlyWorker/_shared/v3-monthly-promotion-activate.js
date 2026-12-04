// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("crypto");
const { isTestRuntime } = require("./test-runtime");
const { isFormalMonthlyRuntime, matchesFundDomain } = require("./v3-formal-monthly-runtime");
const { monthStart } = require("./v3-manual-grant");
const { runTransactionWithRetry } = require("./transaction-retry");
const { promotionItemHash } = require("./v3-monthly-plan-digest");
const { previewMonthlyPromotions, scanV3 } = require("./v3-monthly-promotion-preview");
const { receiptMonth, followingMonth } = require("./v3-receipt-month-fence");
const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
const validDate = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, collection, id) { return (await db.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null; }
function previousMonth(month) {
  monthStart(month); const year = Number(month.slice(0, 4)); const value = Number(month.slice(5));
  return value === 1 ? `${year - 1}-12` : `${year}-${String(value - 1).padStart(2, "0")}`;
}
function grantHash(grant) {
  if (!grant || grant.domain !== "V3" || grant.source !== "MANUAL" || typeof grant.userId !== "string" || !grant.userId.trim()
    || grant.userId.trim() !== grant.userId || grant.memberId !== `V3_MEMBER:${grant.userId}`
    || grant._id !== `V3_MANUAL_GRANT:${grant.memberId}:${grant.effectiveMonth}` || LEVELS.indexOf(grant.targetLevel) <= 0
    || typeof grant.approvedBy !== "string" || !grant.approvedBy.trim() || !validDate(grant.approvedAt)
    || !validDate(grant.effectiveAt) || grant.effectiveAt.getTime() !== monthStart(grant.effectiveMonth).getTime()
    || grant.approvedAt >= grant.effectiveAt) fail("V3_MONTH_MANUAL_INVALID");
  return createHash("sha256").update(JSON.stringify(["V3_MANUAL_GRANT_1", grant._id, grant.memberId, grant.targetLevel,
    grant.effectiveMonth, grant.approvedBy, grant.approvedAt.toISOString(), grant.effectiveAt.toISOString()]), "utf8").digest("hex");
}

// Internal only. The deployment-owned control document must be protected from
// clients and set only after both sets of fenced writers are deployed and all
// older invocations have drained. This function never accepts a client plan.
async function activateMonthlyPromotionRun({ db, effectiveMonth, now = new Date(), runtimeContext = {}, formal = false }) {
  if (formal ? !isFormalMonthlyRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const cutoff = monthStart(effectiveMonth);
  if (!validDate(now) || now < cutoff) fail("V3_MONTH_NOT_DUE");
  const runId = `V3_PROMOTION_RUN:${effectiveMonth}`;
  const existing = await find(db, "v3MonthlyPromotionRuns", runId);
  if (existing && existing.status === "APPLYING") {
    const control = await find(db, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
    if (!matchesFundDomain(existing, formal) || existing.domain !== "V3" || existing.effectiveMonth !== effectiveMonth || !validDate(existing.effectiveAt)
      || existing.effectiveAt.getTime() !== cutoff.getTime() || existing.snapshotVerified !== true
      || existing.predecessorComplete !== true || existing.receiptFenceVerified !== true
      || !matchesFundDomain(control, formal) || control.domain !== "V3" || control.activeMonth !== effectiveMonth || control.receiptWritersFenced !== true
      || control.approvalWritersFenced !== true || control.previousInstancesDrained !== true) fail("V3_MONTH_CONTROL_NOT_READY");
    return { activated: false, reason: "ALREADY_ACTIVE" };
  }
  const manualFence = await find(db, "v3ManualGrantMonths", `V3_GRANT_MONTH:${effectiveMonth}`);
  if (!matchesFundDomain(manualFence, formal) || manualFence.domain !== "V3" || manualFence.month !== effectiveMonth || manualFence.status !== "CLOSED"
    || !Number.isSafeInteger(manualFence.revision) || manualFence.revision < 0 || !validDate(manualFence.closedAt)
    || manualFence.closedAt < cutoff) fail("V3_MONTH_GRANTS_NOT_FENCED");
  const manualFenceRevision = manualFence.revision;
  const manualFenceClosedAt = manualFence.closedAt.getTime();
  const preview = await previewMonthlyPromotions({ db, effectiveMonth, now, runtimeContext, formal });
  const grants = await scanV3(db, "v3ManualGradeGrants");
  const manual = [];
  for (const grant of grants) {
    if (typeof grant.effectiveMonth !== "string") fail("V3_MONTH_MANUAL_INVALID");
    monthStart(grant.effectiveMonth);
    if (grant.effectiveMonth < effectiveMonth && grant.status === "APPROVED") fail("V3_MONTH_PREVIOUS_GRANT_PENDING");
    if (grant.effectiveMonth !== effectiveMonth) continue;
    if (!matchesFundDomain(grant, formal) || grant.status !== "APPROVED") fail("V3_MONTH_MANUAL_INVALID");
    manual.push({ id: grant._id, hash: grantHash(grant) });
  }
  if (manual.length !== manualFenceRevision) fail("V3_MONTH_GRANT_COUNT_MISMATCH");
  const itemHashes = preview.promotions.map((item, index) => promotionItemHash(Object.assign({ effectiveMonth, index }, item)));
  const staged = await find(db, "v3MonthlyPromotionRuns", runId);
  if (!matchesFundDomain(staged, formal) || staged.status !== "PREPARING" || staged.snapshotDigest !== preview.snapshotDigest
    || !Array.isArray(staged.itemHashes) || JSON.stringify(staged.itemHashes) !== JSON.stringify(itemHashes)
    || staged.planCount !== itemHashes.length || staged.nextIndex !== 0) fail("V3_MONTH_STAGE_CONFLICT");
  for (let index = 0; index < itemHashes.length; index += 1) {
    const item = await find(db, "v3MonthlyPromotionItems", `V3_PROMOTION_ITEM:${effectiveMonth}:${index}`);
    if (!matchesFundDomain(item, formal) || item.domain !== "V3" || item.runId !== runId || item.index !== index || item.status !== "PENDING"
      || promotionItemHash(Object.assign({ effectiveMonth }, item)) !== itemHashes[index]) fail("V3_MONTH_STAGE_CONFLICT");
  }
  const execute = async (tx) => {
    const run = await find(tx, "v3MonthlyPromotionRuns", runId);
    const control = await find(tx, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
    const fence = await find(tx, "v3ManualGrantMonths", `V3_GRANT_MONTH:${effectiveMonth}`);
    if (!matchesFundDomain(run, formal) || run.domain !== "V3" || run.effectiveMonth !== effectiveMonth || run.status !== "PREPARING"
      || run.snapshotDigest !== preview.snapshotDigest || JSON.stringify(run.itemHashes) !== JSON.stringify(itemHashes)
      || !validDate(run.effectiveAt) || run.effectiveAt.getTime() !== cutoff.getTime() || run.snapshotVerified !== false
      || run.planCount !== itemHashes.length || run.nextIndex !== 0) fail("V3_MONTH_STAGE_CONFLICT");
    if (!matchesFundDomain(control, formal) || control.domain !== "V3" || control.receiptWritersFenced !== true || control.approvalWritersFenced !== true
      || control.previousInstancesDrained !== true || typeof control.firstMonth !== "string" || !validDate(control.businessStartAt)
      || control.businessStartAt > cutoff) fail("V3_MONTH_CONTROL_NOT_READY");
    monthStart(control.firstMonth);
    const businessStartMonth = receiptMonth(control.businessStartAt);
    if ((control.firstMonth !== businessStartMonth && control.firstMonth !== followingMonth(businessStartMonth))
      || (control.firstMonth === businessStartMonth && control.businessStartAt.getTime() !== monthStart(businessStartMonth).getTime())) fail("V3_MONTH_CONTROL_NOT_READY");
    const prior = previousMonth(effectiveMonth);
    if (effectiveMonth < control.firstMonth || (control.activeMonth && control.activeMonth !== effectiveMonth)
      || (effectiveMonth === control.firstMonth ? control.lastCompletedMonth != null : control.lastCompletedMonth !== prior)) fail("V3_MONTH_PREDECESSOR_INCOMPLETE");
    if (!matchesFundDomain(fence, formal) || fence.domain !== "V3" || fence.month !== effectiveMonth || fence.status !== "CLOSED"
      || !Number.isSafeInteger(fence.revision) || fence.revision < 0 || !validDate(fence.closedAt) || fence.closedAt < cutoff) fail("V3_MONTH_GRANTS_NOT_FENCED");
    if (fence.revision !== manualFenceRevision || fence.closedAt.getTime() !== manualFenceClosedAt) fail("V3_MONTH_GRANTS_NOT_FENCED");
    await tx.collection("v3MonthlyPromotionRuns").doc(runId).update({ data: { status: "APPLYING", snapshotVerified: true,
      predecessorComplete: true, receiptFenceVerified: true, manualGrantIds: manual.map((item) => item.id),
      manualGrantHashes: manual.map((item) => item.hash), manualNextIndex: 0, updatedAt: db.serverDate() } });
    await tx.collection("v3MonthlyPromotionControl").doc("V3_PROMOTION_CONTROL").update({ data: { activeMonth: effectiveMonth, updatedAt: db.serverDate() } });
    return { activated: true, autoCount: itemHashes.length, manualCount: manual.length };
  };
  const result = await runTransactionWithRetry(db, execute, { step: "v3-month-activate" });
  return result.result || result;
}

module.exports = { activateMonthlyPromotionRun, grantHash, previousMonth };
