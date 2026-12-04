// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { isFormalMonthlyRuntime, matchesFundDomain, formalMonthlyFields } = require("./v3-formal-monthly-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
const COLLECTION = "v3ManualGradeGrants";
const MONTHS = "v3ManualGrantMonths";
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(tx, name, id) { return (await tx.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

function monthStart(month) {
  if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail("V3_GRANT_MONTH_INVALID");
  const year = Number(month.slice(0, 4));
  if (year < 2000 || year > 9998) fail("V3_GRANT_MONTH_INVALID");
  return new Date(Date.UTC(year, Number(month.slice(5, 7)) - 1, 1) - 8 * 3600000);
}

async function touchApprovalMonth(tx, db, month, formal) {
  const id = `V3_GRANT_MONTH:${month}`;
  const fence = await find(tx, MONTHS, id);
  if (!fence) {
    await tx.collection(MONTHS).add({ data: { ...formalMonthlyFields(formal), _id: id, domain: "V3", month, status: "OPEN", revision: 1,
      createdAt: db.serverDate(), updatedAt: db.serverDate() } });
  } else {
    if (!matchesFundDomain(fence, formal) || fence.domain !== "V3" || fence.month !== month || !["OPEN", "CLOSED"].includes(fence.status)
      || !Number.isSafeInteger(fence.revision) || fence.revision < 0 || fence.revision >= Number.MAX_SAFE_INTEGER) fail("V3_GRANT_MONTH_INCONSISTENT");
    if (fence.status !== "OPEN") fail("V3_GRANT_MONTH_CLOSED");
    await tx.collection(MONTHS).doc(id).update({ data: { revision: db.command.inc(1), updatedAt: db.serverDate() } });
  }
}

// Internal coordinator only. Approval transactions write the same fence so a
// pre-cutoff approval cannot commit unnoticed after the month is sealed.
async function closeV3ManualGrantMonth({ db, month, now = new Date(), runtimeContext = {}, formal = false, expectedRevision }) {
  if (formal ? !isFormalMonthlyRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const effectiveAt = monthStart(month);
  if (formal && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) fail("V3_MONTH_GRANT_COUNT_MISMATCH");
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now < effectiveAt) fail("V3_GRANT_MONTH_NOT_DUE");
  const execute = async (tx) => {
    const id = `V3_GRANT_MONTH:${month}`;
    const fence = await find(tx, MONTHS, id);
    if (formal && (fence ? fence.revision : 0) !== expectedRevision) fail("V3_MONTH_GRANT_COUNT_MISMATCH");
    if (!fence) {
      await tx.collection(MONTHS).add({ data: { ...formalMonthlyFields(formal), _id: id, domain: "V3", month, status: "CLOSED", revision: 0,
        createdAt: db.serverDate(), updatedAt: db.serverDate(), closedAt: formal ? now : db.serverDate() } });
      return { closed: true };
    }
    if (!matchesFundDomain(fence, formal) || fence.domain !== "V3" || fence.month !== month || !["OPEN", "CLOSED"].includes(fence.status)
      || !Number.isSafeInteger(fence.revision) || fence.revision < 0) fail("V3_GRANT_MONTH_INCONSISTENT");
    if (fence.status === "CLOSED") return { closed: false, reason: "ALREADY_CLOSED" };
    await tx.collection(MONTHS).doc(id).update({ data: { status: "CLOSED", closedAt: formal ? now : db.serverDate(), updatedAt: db.serverDate() } });
    return { closed: true };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-close-grant-month" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-close-grant-month-recheck" });
  }
  return result.result || result;
}

// Internal entry: operatorId and now must be supplied by a trusted server caller.
async function approveV3ManualGrant({ db, userId, targetLevel, effectiveMonth, operatorId, now: fixedNow, clock = () => new Date(), runtimeContext = {}, formal = false }) {
  if (formal ? !isFormalMonthlyRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (typeof userId !== "string" || !userId.trim() || userId !== userId.trim()
    || typeof operatorId !== "string" || !operatorId.trim() || operatorId !== operatorId.trim()
    || (fixedNow !== undefined && (!(fixedNow instanceof Date) || !Number.isFinite(fixedNow.getTime())))) fail("V3_GRANT_INVALID");
  const targetRank = LEVELS.indexOf(targetLevel);
  if (targetRank <= 0) fail("V3_GRANT_LEVEL_INVALID");
  const effectiveAt = monthStart(effectiveMonth);
  const memberId = `V3_MEMBER:${userId}`;
  const grantId = `V3_MANUAL_GRANT:${memberId}:${effectiveMonth}`;
  const execute = async (tx) => {
    const now = fixedNow === undefined ? clock() : fixedNow;
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail("V3_GRANT_INVALID");
    if (effectiveAt.getTime() <= now.getTime()) fail("V3_GRANT_MUST_BE_APPROVED_IN_ADVANCE");
    const member = await find(tx, "v3EconomicMembers", memberId);
    const proof = await find(tx, "v3InitialMemberIdentities", `INITIAL_MEMBER:${userId}`);
    if ((formal && [member, proof].some((row) => !matchesFundDomain(row, true)))
      || !member || member.domain !== "V3" || member.userId !== userId || LEVELS.indexOf(member.identityLevel) < 0
      || !proof || proof.domain !== "V3" || proof.userId !== userId || proof.memberId !== memberId
      || proof.type !== "INITIAL_MEMBER" || proof.level !== "MEMBER" || !(proof.effectiveAt instanceof Date)
      || !Number.isFinite(proof.effectiveAt.getTime()) || proof.effectiveAt.getTime() > now.getTime()) fail("V3_GRANT_MEMBER_INVALID");
    const existing = await find(tx, COLLECTION, grantId);
    if (existing) {
      if (!matchesFundDomain(existing, formal) || existing.domain !== "V3" || existing.memberId !== memberId || existing.userId !== userId
        || existing.targetLevel !== targetLevel || existing.effectiveMonth !== effectiveMonth
        || existing.status !== "APPROVED" || !(existing.effectiveAt instanceof Date)
        || existing.effectiveAt.getTime() !== effectiveAt.getTime()) fail("V3_GRANT_CONFLICT");
      return { created: false, grant: existing };
    }
    if (targetRank <= LEVELS.indexOf(member.identityLevel)) fail("V3_GRANT_NOT_AN_UPGRADE");
    await touchApprovalMonth(tx, db, effectiveMonth, formal);
    const beforeWrite = fixedNow === undefined ? clock() : fixedNow;
    if (!(beforeWrite instanceof Date) || !Number.isFinite(beforeWrite.getTime())) fail("V3_GRANT_INVALID");
    if (beforeWrite.getTime() >= effectiveAt.getTime()) fail("V3_GRANT_MUST_BE_APPROVED_IN_ADVANCE");
    const grant = { ...formalMonthlyFields(formal), _id: grantId, domain: "V3", userId, memberId, fromLevelAtApproval: member.identityLevel,
      targetLevel, effectiveMonth, effectiveAt, status: "APPROVED", source: "MANUAL", approvedBy: operatorId,
      approvedAt: formal ? beforeWrite : db.serverDate(), createdAt: db.serverDate() };
    await tx.collection(COLLECTION).add({ data: grant });
    return { created: true, grant };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-manual-grant-approval" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-manual-grant-approval-recheck" });
  }
  return result.result || result;
}
// Call only from the coordinated month-start processor, after verifying that
// all earlier grade-dependent work is blocked until this month is complete.
async function applyV3ManualGrant({ db, grantId, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (typeof grantId !== "string" || !grantId.startsWith("V3_MANUAL_GRANT:V3_MEMBER:")
    || !(now instanceof Date) || !Number.isFinite(now.getTime())) fail("V3_GRANT_INVALID");
  const execute = async (tx) => {
    const grant = await find(tx, COLLECTION, grantId);
    if (!matchesFundDomain(grant, false) || grant.domain !== "V3" || grant.source !== "MANUAL" || !["APPROVED", "APPLIED", "SUPERSEDED"].includes(grant.status)
      || grant.memberId !== `V3_MEMBER:${grant.userId}` || grantId !== `V3_MANUAL_GRANT:${grant.memberId}:${grant.effectiveMonth}`
      || !(grant.effectiveAt instanceof Date) || grant.effectiveAt.getTime() !== monthStart(grant.effectiveMonth).getTime()
      || LEVELS.indexOf(grant.targetLevel) <= 0 || typeof grant.approvedBy !== "string" || !grant.approvedBy.trim()
      || !(grant.approvedAt instanceof Date) || !Number.isFinite(grant.approvedAt.getTime())
      || grant.approvedAt.getTime() >= grant.effectiveAt.getTime()) fail("V3_GRANT_INCONSISTENT");
    if (grant.effectiveAt.getTime() > now.getTime()) fail("V3_GRANT_NOT_DUE");
    const eventId = `V3_GRADE_EVENT:${grantId}`;
    const previous = await find(tx, "v3GradeEvents", eventId);
    if (grant.status !== "APPROVED") {
      if (!previous || previous.domain !== "V3" || previous.memberId !== grant.memberId || previous.source !== "MANUAL"
        || previous.countsForCultivation !== false || previous.grantId !== grantId || previous.outcome !== grant.status
        || !(previous.effectiveAt instanceof Date) || previous.effectiveAt.getTime() !== grant.effectiveAt.getTime()) fail("V3_GRANT_INCONSISTENT");
      return { applied: false, reason: "ALREADY_PROCESSED" };
    }
    if (previous) fail("V3_GRANT_INCONSISTENT");
    const member = await find(tx, "v3EconomicMembers", grant.memberId);
    if (!member || member.domain !== "V3" || member.userId !== grant.userId || LEVELS.indexOf(member.identityLevel) < 0) fail("V3_GRANT_MEMBER_INVALID");
    // A later grade already exists. The month coordinator must resolve missing
    // earlier events in order; using today's grade would rewrite history.
    if (member.identityLevelSince != null && (!(member.identityLevelSince instanceof Date)
      || !Number.isFinite(member.identityLevelSince.getTime()) || member.identityLevelSince.getTime() > grant.effectiveAt.getTime())) {
      fail("V3_GRANT_GRADE_HISTORY_OUT_OF_ORDER");
    }
    const fromLevel = member.identityLevel;
    const applied = LEVELS.indexOf(grant.targetLevel) > LEVELS.indexOf(fromLevel);
    const outcome = applied ? "APPLIED" : "SUPERSEDED";
    if (applied) await tx.collection("v3EconomicMembers").doc(grant.memberId).update({ data: { identityLevel: grant.targetLevel, identityLevelSince: grant.effectiveAt, updatedAt: db.serverDate() } });
    await tx.collection("v3GradeEvents").add({ data: { _id: eventId, domain: "V3", memberId: grant.memberId,
      grantId, source: "MANUAL", countsForCultivation: false, fromLevel,
      toLevel: applied ? grant.targetLevel : fromLevel, outcome, effectiveAt: grant.effectiveAt, createdAt: db.serverDate() } });
    await tx.collection(COLLECTION).doc(grantId).update({ data: { status: outcome, processedAt: db.serverDate() } });
    return { applied, outcome };
  };
  const result = await runTransactionWithRetry(db, execute, { step: "v3-manual-grant-apply" });
  return result.result || result;
}
module.exports = { COLLECTION, MONTHS, monthStart, closeV3ManualGrantMonth, approveV3ManualGrant, applyV3ManualGrant };
