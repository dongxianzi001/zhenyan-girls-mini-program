// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { isFormalMonthlyRuntime, matchesFundDomain } = require("./v3-formal-monthly-runtime");
const { monthStart } = require("./v3-manual-grant");
const { runTransactionWithRetry } = require("./transaction-retry");
const { promotionItemHash } = require("./v3-monthly-plan-digest");
const { grantHash, previousMonth } = require("./v3-monthly-promotion-activate");
const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, collection, id) { return (await db.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal only; a closed month may be released to grade-dependent settlement
// only after every staged automatic item and manual grant has an audit event.
async function completeMonthlyPromotionRun({ db, effectiveMonth, now = new Date(), runtimeContext = {}, formal = false }) {
  if (formal ? !isFormalMonthlyRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const cutoff = monthStart(effectiveMonth);
  if (!date(now) || now < cutoff) fail("V3_MONTH_NOT_DUE");
  const runId = `V3_PROMOTION_RUN:${effectiveMonth}`;
  const run = await find(db, "v3MonthlyPromotionRuns", runId);
  if (!matchesFundDomain(run, formal) || run.domain !== "V3" || run.effectiveMonth !== effectiveMonth || !["APPLYING", "COMPLETE"].includes(run.status)
    || !date(run.effectiveAt) || run.effectiveAt.getTime() !== cutoff.getTime() || run.snapshotVerified !== true
    || run.predecessorComplete !== true || run.receiptFenceVerified !== true || !Number.isSafeInteger(run.planCount)
    || run.planCount < 0 || run.nextIndex !== run.planCount || !Array.isArray(run.itemHashes) || run.itemHashes.length !== run.planCount
    || !Array.isArray(run.manualGrantIds) || !Array.isArray(run.manualGrantHashes)
    || run.manualGrantIds.length !== run.manualGrantHashes.length || run.manualNextIndex !== run.manualGrantIds.length) fail("V3_MONTH_RUN_INCOMPLETE");
  for (let index = 0; index < run.planCount; index += 1) {
    const itemId = `V3_PROMOTION_ITEM:${effectiveMonth}:${index}`;
    const item = await find(db, "v3MonthlyPromotionItems", itemId);
    const event = await find(db, "v3GradeEvents", `V3_GRADE_EVENT:AUTO:${effectiveMonth}:${index}`);
    if (!matchesFundDomain(item, formal) || item.domain !== "V3" || item.runId !== runId || item.index !== index || item.status !== "DONE"
      || promotionItemHash(Object.assign({ effectiveMonth }, item)) !== run.itemHashes[index]
      || !matchesFundDomain(event, formal) || event.domain !== "V3" || event.source !== "AUTO" || event.outcome !== "APPLIED" || event.countsForCultivation !== true
      || event.memberId !== item.memberId || event.fromLevel !== item.fromLevel || event.toLevel !== item.toLevel
      || event.runId !== runId || event.itemId !== itemId || !date(event.effectiveAt) || event.effectiveAt.getTime() !== cutoff.getTime()) fail("V3_MONTH_AUDIT_INCONSISTENT");
  }
  for (let index = 0; index < run.manualGrantIds.length; index += 1) {
    const id = run.manualGrantIds[index];
    const grant = await find(db, "v3ManualGradeGrants", id);
    const event = await find(db, "v3GradeEvents", `V3_GRADE_EVENT:${id}`);
    if (!matchesFundDomain(grant, formal) || grant.effectiveMonth !== effectiveMonth || grantHash(grant) !== run.manualGrantHashes[index]
      || !["APPLIED", "SUPERSEDED"].includes(grant.status) || !matchesFundDomain(event, formal) || event.domain !== "V3"
      || event.source !== "MANUAL" || event.countsForCultivation !== false || event.grantId !== id
      || event.memberId !== grant.memberId || event.outcome !== grant.status || !date(event.effectiveAt)
      || LEVELS.indexOf(event.fromLevel) < 0 || (grant.status === "APPLIED"
        ? event.toLevel !== grant.targetLevel || LEVELS.indexOf(event.toLevel) <= LEVELS.indexOf(event.fromLevel)
        : event.toLevel !== event.fromLevel || LEVELS.indexOf(grant.targetLevel) > LEVELS.indexOf(event.fromLevel))
      || event.effectiveAt.getTime() !== cutoff.getTime()) fail("V3_MONTH_AUDIT_INCONSISTENT");
  }
  const execute = async (tx) => {
    const current = await find(tx, "v3MonthlyPromotionRuns", runId);
    const control = await find(tx, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
    if (!matchesFundDomain(current, formal) || current.domain !== "V3" || !matchesFundDomain(control, formal) || control.domain !== "V3" || control.receiptWritersFenced !== true
      || control.approvalWritersFenced !== true || control.previousInstancesDrained !== true) fail("V3_MONTH_CONTROL_NOT_READY");
    if (current.status === "COMPLETE") {
      if (typeof control.lastCompletedMonth !== "string" || control.lastCompletedMonth < effectiveMonth) fail("V3_MONTH_CONTROL_NOT_READY");
      return { completed: false, reason: "ALREADY_COMPLETE" };
    }
    if (current.status !== "APPLYING" || control.activeMonth !== effectiveMonth || current.snapshotDigest !== run.snapshotDigest
      || current.snapshotVerified !== true || current.predecessorComplete !== true || current.receiptFenceVerified !== true
      || current.planCount !== run.planCount
      || current.nextIndex !== run.planCount || current.manualNextIndex !== run.manualGrantIds.length
      || JSON.stringify(current.itemHashes) !== JSON.stringify(run.itemHashes)
      || JSON.stringify(current.manualGrantIds) !== JSON.stringify(run.manualGrantIds)
      || JSON.stringify(current.manualGrantHashes) !== JSON.stringify(run.manualGrantHashes)
      || (effectiveMonth === control.firstMonth ? control.lastCompletedMonth != null : control.lastCompletedMonth !== previousMonth(effectiveMonth))) fail("V3_MONTH_CONTROL_NOT_READY");
    await tx.collection("v3MonthlyPromotionRuns").doc(runId).update({ data: { status: "COMPLETE", completedAt: db.serverDate(), updatedAt: db.serverDate() } });
    await tx.collection("v3MonthlyPromotionControl").doc("V3_PROMOTION_CONTROL").update({ data: { activeMonth: null,
      lastCompletedMonth: effectiveMonth, updatedAt: db.serverDate() } });
    return { completed: true };
  };
  const result = await runTransactionWithRetry(db, execute, { step: "v3-month-complete" });
  return result.result || result;
}
module.exports = { completeMonthlyPromotionRun };
