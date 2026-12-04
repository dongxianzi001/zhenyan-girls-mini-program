// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { isFormalMonthlyRuntime, matchesFundDomain, formalMonthlyFields } = require("./v3-formal-monthly-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { monthStart } = require("./v3-manual-grant");
const { promotionItemHash } = require("./v3-monthly-plan-digest");
const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
function fail(code) { throw Object.assign(new Error(code), { code }); }
function date(value) { return value instanceof Date && Number.isFinite(value.getTime()); }
async function find(tx, collection, id) { return (await tx.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal only. A trusted coordinator must persist an immutable, verified
// snapshot and plan before moving a run to APPLYING; no client action may
// create or change those records. Each transaction advances exactly one item.
async function applyMonthlyPromotionItem({ db, effectiveMonth, index, now = new Date(), runtimeContext = {}, formal = false }) {
  if (formal ? !isFormalMonthlyRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const effectiveAt = monthStart(effectiveMonth);
  if (!date(now) || now < effectiveAt || !Number.isSafeInteger(index) || index < 0) fail("V3_MONTH_APPLY_INVALID");
  const runId = `V3_PROMOTION_RUN:${effectiveMonth}`;
  const itemId = `V3_PROMOTION_ITEM:${effectiveMonth}:${index}`;
  const gradeId = `V3_GRADE_EVENT:AUTO:${effectiveMonth}:${index}`;
  const execute = async (tx) => {
    const run = await find(tx, "v3MonthlyPromotionRuns", runId);
    const item = await find(tx, "v3MonthlyPromotionItems", itemId);
    const control = await find(tx, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
    if (!matchesFundDomain(run, formal) || run.domain !== "V3" || run.effectiveMonth !== effectiveMonth || !["APPLYING", "COMPLETE"].includes(run.status)
      || !date(run.effectiveAt) || run.effectiveAt.getTime() !== effectiveAt.getTime()
      || run.snapshotVerified !== true || run.predecessorComplete !== true || run.receiptFenceVerified !== true
      || !Number.isSafeInteger(run.planCount) || run.planCount < 0 || !Number.isSafeInteger(run.nextIndex)
      || run.nextIndex < 0 || run.nextIndex > run.planCount || index >= run.planCount
      || !Array.isArray(run.itemHashes) || run.itemHashes.length !== run.planCount
      || (run.status === "COMPLETE" && run.nextIndex !== run.planCount)) fail("V3_MONTH_RUN_INVALID");
    if (!matchesFundDomain(control, formal) || control.domain !== "V3" || control.receiptWritersFenced !== true || control.approvalWritersFenced !== true
      || control.previousInstancesDrained !== true || (run.status === "APPLYING" && control.activeMonth !== effectiveMonth)
      || (run.status === "COMPLETE" && (typeof control.lastCompletedMonth !== "string" || control.lastCompletedMonth < effectiveMonth))) fail("V3_MONTH_CONTROL_NOT_READY");
    if (!matchesFundDomain(item, formal) || item.domain !== "V3" || item.runId !== runId || item.index !== index
      || typeof item.memberId !== "string" || !item.memberId.startsWith("V3_MEMBER:") || item.memberId.length <= "V3_MEMBER:".length
      || !["PENDING", "DONE"].includes(item.status) || LEVELS.indexOf(item.fromLevel) < 0
      || LEVELS.indexOf(item.toLevel) !== LEVELS.indexOf(item.fromLevel) + 1) fail("V3_MONTH_PLAN_ITEM_INVALID");
    if (run.itemHashes[index] !== promotionItemHash({ effectiveMonth, index, memberId: item.memberId,
      fromLevel: item.fromLevel, toLevel: item.toLevel, lifetimePerformanceFen: item.lifetimePerformanceFen })) fail("V3_MONTH_PLAN_ITEM_MISMATCH");
    const prior = await find(tx, "v3GradeEvents", gradeId);
    if (item.status === "DONE") {
      if (run.nextIndex <= index || !matchesFundDomain(prior, formal) || prior.domain !== "V3" || prior.memberId !== item.memberId
        || prior.source !== "AUTO" || prior.outcome !== "APPLIED" || prior.countsForCultivation !== true
        || prior.fromLevel !== item.fromLevel || prior.toLevel !== item.toLevel || prior.runId !== runId || prior.itemId !== itemId
        || !date(prior.effectiveAt) || prior.effectiveAt.getTime() !== effectiveAt.getTime()) fail("V3_MONTH_APPLY_INCONSISTENT");
      return { applied: false, reason: "ALREADY_APPLIED", index };
    }
    if (run.status !== "APPLYING" || prior || run.nextIndex !== index || run.manualNextIndex !== 0) fail("V3_MONTH_APPLY_OUT_OF_ORDER");
    const userId = item.memberId.slice("V3_MEMBER:".length);
    const member = await find(tx, "v3EconomicMembers", item.memberId);
    const identity = await find(tx, "v3InitialMemberIdentities", `INITIAL_MEMBER:${userId}`);
    if ((formal && [member, identity].some((row) => !matchesFundDomain(row, true)))
      || !member || member.domain !== "V3" || member.userId !== userId || member.identityLevel !== item.fromLevel
      || !identity || identity.domain !== "V3" || identity.userId !== userId || identity.memberId !== item.memberId
      || identity.type !== "INITIAL_MEMBER" || identity.level !== "MEMBER" || !date(identity.createdAt) || !date(identity.effectiveAt) || identity.effectiveAt >= effectiveAt
      || (member.identityLevelSince != null && (!date(member.identityLevelSince) || member.identityLevelSince > effectiveAt))) fail("V3_MONTH_MEMBER_CHANGED");
    await tx.collection("v3EconomicMembers").doc(item.memberId).update({ data: { identityLevel: item.toLevel,
      identityLevelSince: effectiveAt, updatedAt: db.serverDate() } });
    await tx.collection("v3GradeEvents").add({ data: { ...formalMonthlyFields(formal), _id: gradeId, domain: "V3", memberId: item.memberId,
      source: "AUTO", outcome: "APPLIED", countsForCultivation: true, fromLevel: item.fromLevel, toLevel: item.toLevel,
      effectiveAt, runId, itemId, createdAt: db.serverDate() } });
    await tx.collection("v3MonthlyPromotionItems").doc(itemId).update({ data: { status: "DONE", appliedAt: db.serverDate() } });
    await tx.collection("v3MonthlyPromotionRuns").doc(runId).update({ data: { nextIndex: index + 1, updatedAt: db.serverDate() } });
    return { applied: true, index, memberId: item.memberId, toLevel: item.toLevel };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-month-promotion-apply" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-month-promotion-apply-recheck" });
  }
  return result.result || result;
}

module.exports = { applyMonthlyPromotionItem };
