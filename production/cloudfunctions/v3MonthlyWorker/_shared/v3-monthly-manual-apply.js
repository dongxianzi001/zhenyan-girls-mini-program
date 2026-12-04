// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { isFormalMonthlyRuntime, matchesFundDomain, formalMonthlyFields } = require("./v3-formal-monthly-runtime");
const { monthStart } = require("./v3-manual-grant");
const { grantHash } = require("./v3-monthly-promotion-activate");
const { runTransactionWithRetry } = require("./transaction-retry");
const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(tx, collection, id) { return (await tx.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null; }

// Called only by the internal coordinator, after all automatic items. The
// grant, audit event, member level and month progress commit together.
async function applyMonthlyManualGrant({ db, effectiveMonth, index, now = new Date(), runtimeContext = {}, formal = false }) {
  if (formal ? !isFormalMonthlyRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const effectiveAt = monthStart(effectiveMonth);
  if (!date(now) || now < effectiveAt || !Number.isSafeInteger(index) || index < 0) fail("V3_MONTH_APPLY_INVALID");
  const runId = `V3_PROMOTION_RUN:${effectiveMonth}`;
  const execute = async (tx) => {
    const run = await find(tx, "v3MonthlyPromotionRuns", runId);
    const control = await find(tx, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
    if (!matchesFundDomain(run, formal) || run.domain !== "V3" || run.effectiveMonth !== effectiveMonth || !["APPLYING", "COMPLETE"].includes(run.status)
      || !date(run.effectiveAt) || run.effectiveAt.getTime() !== effectiveAt.getTime() || run.snapshotVerified !== true
      || run.predecessorComplete !== true || run.receiptFenceVerified !== true || !Number.isSafeInteger(run.planCount)
      || run.nextIndex !== run.planCount || !Array.isArray(run.manualGrantIds) || !Array.isArray(run.manualGrantHashes)
      || run.manualGrantIds.length !== run.manualGrantHashes.length || !Number.isSafeInteger(run.manualNextIndex)
      || run.manualNextIndex < 0 || run.manualNextIndex > run.manualGrantIds.length || index >= run.manualGrantIds.length) fail("V3_MONTH_RUN_INVALID");
    if (!matchesFundDomain(control, formal) || control.domain !== "V3" || control.receiptWritersFenced !== true || control.approvalWritersFenced !== true
      || control.previousInstancesDrained !== true || (run.status === "APPLYING" && control.activeMonth !== effectiveMonth)
      || (run.status === "COMPLETE" && (typeof control.lastCompletedMonth !== "string" || control.lastCompletedMonth < effectiveMonth))) fail("V3_MONTH_CONTROL_NOT_READY");
    const grantId = run.manualGrantIds[index];
    const grant = await find(tx, "v3ManualGradeGrants", grantId);
    if (!matchesFundDomain(grant, formal) || grant.effectiveMonth !== effectiveMonth || grantHash(grant) !== run.manualGrantHashes[index]) fail("V3_MONTH_MANUAL_MISMATCH");
    const eventId = `V3_GRADE_EVENT:${grantId}`;
    const prior = await find(tx, "v3GradeEvents", eventId);
    if (run.manualNextIndex > index) {
      if (!matchesFundDomain(prior, formal) || prior.domain !== "V3" || prior.memberId !== grant.memberId || prior.source !== "MANUAL"
        || prior.countsForCultivation !== false || prior.grantId !== grantId || prior.outcome !== grant.status
        || !["APPLIED", "SUPERSEDED"].includes(grant.status) || !date(prior.effectiveAt)
        || LEVELS.indexOf(prior.fromLevel) < 0 || (grant.status === "APPLIED"
          ? prior.toLevel !== grant.targetLevel || LEVELS.indexOf(prior.toLevel) <= LEVELS.indexOf(prior.fromLevel)
          : prior.toLevel !== prior.fromLevel || LEVELS.indexOf(grant.targetLevel) > LEVELS.indexOf(prior.fromLevel))
        || prior.effectiveAt.getTime() !== effectiveAt.getTime()) fail("V3_MONTH_MANUAL_INCONSISTENT");
      return { applied: false, reason: "ALREADY_PROCESSED", index };
    }
    if (run.status !== "APPLYING" || run.manualNextIndex !== index || grant.status !== "APPROVED" || prior) fail("V3_MONTH_APPLY_OUT_OF_ORDER");
    const member = await find(tx, "v3EconomicMembers", grant.memberId);
    const identity = await find(tx, "v3InitialMemberIdentities", `INITIAL_MEMBER:${grant.userId}`);
    if ((formal && [member, identity].some((row) => !matchesFundDomain(row, true)))
      || !member || member.domain !== "V3" || member.userId !== grant.userId || LEVELS.indexOf(member.identityLevel) < 0
      || !identity || identity.domain !== "V3" || identity.userId !== grant.userId || identity.memberId !== grant.memberId
      || identity.type !== "INITIAL_MEMBER" || identity.level !== "MEMBER" || !date(identity.createdAt)
      || !date(identity.effectiveAt) || identity.effectiveAt >= effectiveAt
      || (member.identityLevelSince != null && (!date(member.identityLevelSince) || member.identityLevelSince > effectiveAt))) fail("V3_MONTH_MEMBER_CHANGED");
    const fromLevel = member.identityLevel;
    const applied = LEVELS.indexOf(grant.targetLevel) > LEVELS.indexOf(fromLevel);
    const outcome = applied ? "APPLIED" : "SUPERSEDED";
    if (applied) await tx.collection("v3EconomicMembers").doc(grant.memberId).update({ data: { identityLevel: grant.targetLevel,
      identityLevelSince: effectiveAt, updatedAt: db.serverDate() } });
    await tx.collection("v3GradeEvents").add({ data: { ...formalMonthlyFields(formal), _id: eventId, domain: "V3", memberId: grant.memberId, grantId,
      source: "MANUAL", countsForCultivation: false, fromLevel,
      toLevel: applied ? grant.targetLevel : fromLevel, outcome, effectiveAt, createdAt: db.serverDate() } });
    await tx.collection("v3ManualGradeGrants").doc(grantId).update({ data: { status: outcome, processedAt: db.serverDate() } });
    await tx.collection("v3MonthlyPromotionRuns").doc(runId).update({ data: { manualNextIndex: index + 1, updatedAt: db.serverDate() } });
    return { applied, outcome, index };
  };
  const result = await runTransactionWithRetry(db, execute, { step: "v3-month-manual-apply" });
  return result.result || result;
}
module.exports = { applyMonthlyManualGrant };
