// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isFormalDirectWeekRuntime } = require("./v3-formal-direct-coordinator");
const { isFormalReceipt, FORMAL_RECEIPT_SCOPE, hasFormalWeekCoverage } = require("./v3-formal-receipt-fence");
const { COLLECTION, previewFormalTeamSource, matchesFormalTeamSource, readReceipt, recordFormalTeamSource } = require("./v3-formal-team-source");
const { findFormalRow: find } = require("./v3-formal-direct-source");
const { formalItemHash } = require("./v3-formal-settlement-link");
const { applyFormalWalletCredit } = require("./v3-formal-wallet-credit");
const { runTransactionWithRetry } = require("./transaction-retry");
const { cutoff } = require("./v3-receipt-week-fence");

const { prepareSourcePage } = require("./v3-formal-source-pages");

const CREDITS = "v3FormalSettlementCredits";
function fail(code) { throw Object.assign(new Error(code), { code }); }
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
const codeFor = (error) => /^[A-Z0-9_]{1,80}$/.test(error?.code || "") ? error.code : "V3_FORMAL_TEAM_POST_FAILED";

function isFormalTeamWeekRuntime(env, context) {
  return env?.V3_FORMAL_TEAM_WEEK_RELEASE === "enabled" && isFormalDirectWeekRuntime(env, context);
}

function formalTeamCreditFields(source, recipient) {
  const rewardId = `V3_FORMAL_TEAM:${source.eventId}:${recipient.memberId}`;
  const fields = { ...FORMAL_RECEIPT_SCOPE, _id: `V3_FORMAL_CREDIT:${rewardId}`, status: "SETTLED", runId: source._id, itemId: rewardId,
    type: "TEAM", rewardId, sourceId: source.eventId, beneficiaryMemberId: recipient.memberId, level: recipient.level,
    amountFen: recipient.amountFen, ruleVersion: source.ruleVersion, settlementDate: source.week, sourceEvidenceHash: source.sourceEvidenceHash };
  return { ...fields, itemHash: formalItemHash(fields, source.sourceEvidenceHash) };
}

async function assertWeekReady(tx, week, now) {
  const end = cutoff(week);
  const control = await find(tx, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
  const fence = await find(tx, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${week}`);
  const direct = await find(tx, "v3FormalSettlementRuns", `V3_FORMAL_DIRECT_WEEK:${week}`);
  if (!date(now) || now.getTime() < end.getTime() + 2 * 3600000
    || !hasFormalWeekCoverage(control, week) || week < control.firstFormalDirectWeek
    || typeof control.lastFormalDirectWeek !== "string" || control.lastFormalDirectWeek < week
    || !isFormalReceipt(fence) || fence.week !== week || fence.status !== "CLOSED" || fence.boundaryCount !== 0
    || !date(fence.closedAt) || fence.closedAt <= end || fence.closedAt > now
    || !isFormalReceipt(direct) || direct.settlementDate !== week || direct.status !== "SETTLEMENT_COMPLETE"
    || direct.snapshotVerified !== true || direct.walletPostingStatus !== "COMPLETE" || !date(direct.walletPostedAt)
    || !Number.isSafeInteger(direct.itemCount) || direct.itemCount < 0 || direct.postedNextIndex !== direct.itemCount
    || direct.nextIndex !== direct.itemCount || !Array.isArray(direct.itemHashes) || direct.itemHashes.length !== direct.itemCount
    || !Number.isSafeInteger(direct.totalFen) || direct.totalFen < 0 || direct.postedTotalFen !== direct.totalFen
    || !Number.isSafeInteger(fence.revision) || fence.revision < 1 || fence.revision !== direct.receiptCount) {
    fail("V3_FORMAL_TEAM_WEEK_NOT_READY");
  }
  return [week, fence.revision, fence.closedAt.toISOString(), direct.snapshotDigest];
}

async function prepareTeamWeek(db, week, now, runtimeContext) {
  const fence = await assertWeekReady(db,week,now);
  const end = cutoff(week), start = new Date(+end - 7 * 86400000);
  const progress = await prepareSourcePage({
    db, key:"TEAM:"+week, fence, expected:fence[1], window:{start,end},
    verifyFence: tx => assertWeekReady(tx,week,now),
    derive: async event => {
      const snapshot = await previewFormalTeamSource({db,eventId:event._id,runtimeContext});
      if (snapshot.week !== week) fail("V3_FORMAL_TEAM_SOURCE_INVALID");
      let current = await find(db,COLLECTION,snapshot._id);
      if (!current) {
        const task = await find(db,"v3EconomicTasks","V3_TASK:MARKET_FORMAL:"+event._id);
        if (!isFormalReceipt(task) || task.kind !== "MARKET_FORMAL" || task.eventId !== event._id || task.status !== "PENDING")
          fail("V3_FORMAL_TEAM_TASK_INVALID");
        await recordFormalTeamSource({db,eventId:event._id,runtimeContext});
        current = await find(db,COLLECTION,snapshot._id);
      }
      if (!matchesFormalTeamSource(current,snapshot)) fail("V3_FORMAL_TEAM_SOURCE_CHANGED");
      return [event._id,snapshot.sourceEvidenceHash];
    }
  });
  return { complete:progress.complete, fence };
}

// At most three recipients (one per eligible level). Their credits and the
// source's posting marker commit together, independent of deferred orders.
async function postFormalTeamSource({ db, eventId, runtimeContext, now = new Date() }) {
  if (!isFormalTeamWeekRuntime(process.env, runtimeContext)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  const snapshot = await previewFormalTeamSource({ db, eventId, runtimeContext });
  if (snapshot.recipients.length > 3) fail("V3_FORMAL_TEAM_SOURCE_INVALID");
  const verification = await prepareTeamWeek(db,snapshot.week,now,runtimeContext);
  if (!verification.complete) return { created:false, verifying:true };
  const execute = async (tx) => {
    if (JSON.stringify(await assertWeekReady(tx,snapshot.week,now)) !== JSON.stringify(verification.fence)) fail("V3_FORMAL_TEAM_WEEK_NOT_READY");
    const latest = await readReceipt(tx, eventId);
    const source = await find(tx, COLLECTION, snapshot._id);
    if (latest.receipt.evidenceHash !== snapshot.receiptsHash || !matchesFormalTeamSource(source, snapshot)
      || !["PENDING", "COMPLETE"].includes(source.walletPostingStatus)) fail("V3_FORMAL_TEAM_SOURCE_CHANGED");
    const complete = source.walletPostingStatus === "COMPLETE";
    const at = db.serverDate();
    const creditIds = [];
    let totalFen = 0;
    for (const recipient of snapshot.recipients) {
      const fields = formalTeamCreditFields(source, recipient);
      const credit = { ...fields, settledAt: at, peerAccrualStatus: "PENDING", peerAccrualAttempts: 0 };
      const existing = await find(tx, CREDITS, fields._id);
      if (complete ? !existing || !date(existing.settledAt)
        || Object.entries(fields).some(([key, value]) => existing[key] !== value) : existing) fail("V3_FORMAL_TEAM_POST_CONFLICT");
      const beneficiary = await find(tx, "v3EconomicMembers", recipient.memberId);
      if (!isFormalReceipt(beneficiary) || recipient.memberId !== `V3_MEMBER:${beneficiary.userId}`
        || typeof beneficiary.userId !== "string" || !beneficiary.userId.trim()) fail("V3_FORMAL_TEAM_SOURCE_INVALID");
      const posted = await applyFormalWalletCredit({ tx, db, credit: existing || credit, beneficiary, existing });
      if (posted.created === complete) fail("V3_FORMAL_TEAM_POST_CONFLICT");
      creditIds.push(fields._id);
      totalFen += recipient.amountFen;
      if (!Number.isSafeInteger(totalFen)) fail("V3_FORMAL_TEAM_POST_CONFLICT");
    }
    if (complete) {
      if (!date(source.walletPostedAt) || source.postedTotalFen !== totalFen
        || JSON.stringify(source.creditIds) !== JSON.stringify(creditIds)) fail("V3_FORMAL_TEAM_POST_CONFLICT");
    } else {
      const updated = await tx.collection(COLLECTION).doc(source._id).update({ data: {
        walletPostingStatus: "COMPLETE", walletPostedAt: at, postedTotalFen: totalFen, creditIds, updatedAt: at
      } });
      if (updated?.stats && updated.stats.updated !== 1) fail("V3_FORMAL_TEAM_POST_CONFLICT");
    }
    return { created: !complete, creditCount: creditIds.length, totalFen };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-formal-team-post" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error?.message || error?.errMsg || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-formal-team-post-recheck" });
  }
  return result?.result ?? result;
}

async function runFormalTeamBatch({ db, runtimeContext, now = new Date(), maxSources = 5 }) {
  if (!isFormalTeamWeekRuntime(process.env, runtimeContext)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  if (!date(now) || !Number.isSafeInteger(maxSources) || maxSources < 1 || maxSources > 10) fail("V3_FORMAL_TEAM_BATCH_INVALID");
  const control = await find(db, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
  if (!isFormalReceipt(control) || !control.lastFormalDirectWeek) return { processed: 0, failed: 0, errorCodes: {} };
  cutoff(control.lastFormalDirectWeek);
  const result = await db.collection(COLLECTION).where({ ...FORMAL_RECEIPT_SCOPE, walletPostingStatus: "PENDING",
    week: db.command.lte(control.lastFormalDirectWeek) }).orderBy("postingAttempts", "asc").orderBy("week", "asc")
    .orderBy("_id", "asc").limit(maxSources).get();
  const summary = { processed: 0, failed: 0, errorCodes: {} };
  for (const source of result.data) {
    try {
      if (source._id !== `V3_FORMAL_TEAM_SOURCE:${source.eventId}`) fail("V3_FORMAL_TEAM_SOURCE_INVALID");
      if ((await postFormalTeamSource({ db, eventId: source.eventId, now, runtimeContext })).created) summary.processed++;
    } catch (error) {
      const code = codeFor(error);
      summary.failed++;
      summary.errorCodes[code] = (summary.errorCodes[code] || 0) + 1;
      try {
        await db.collection(COLLECTION).where({ ...FORMAL_RECEIPT_SCOPE, _id: source._id, walletPostingStatus: "PENDING" })
          .update({ data: { postingAttempts: db.command.inc(1), lastPostingErrorCode: code, lastPostingAttemptAt: now, updatedAt: db.serverDate() } });
      } catch (_) {
        summary.errorCodes.V3_FORMAL_TEAM_POST_AUDIT_FAILED = (summary.errorCodes.V3_FORMAL_TEAM_POST_AUDIT_FAILED || 0) + 1;
      }
    }
  }
  return summary;
}

// Advance only over receipts whose immutable market and wallet records reconcile.
async function reconcileFormalTeamWeek({ db, runtimeContext, now = new Date(), limit = 5 }) {
  if (!isFormalTeamWeekRuntime(process.env, runtimeContext)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  const controlId = "V3_WEEK_CONTROL";
  const control = await find(db, "v3WeeklySettlementControl", controlId);
  if (!isFormalReceipt(control) || !control.lastFormalDirectWeek) return { completed: false };
  const week = control.lastFormalTeamWeek
    ? new Date(Date.parse(control.lastFormalTeamWeek + "T00:00:00Z") + 7 * 86400000).toISOString().slice(0, 10)
    : control.firstFormalDirectWeek;
  if (week > control.lastFormalDirectWeek) return { completed: false };
  const runId = `V3_FORMAL_TEAM_WEEK:${week}`;
  const run = await find(db, "v3FormalSettlementRuns", runId);
  if (run && (!isFormalReceipt(run) || run.status !== "RECONCILING" || run.settlementDate !== week)) fail("V3_FORMAL_TEAM_RUN_INVALID");
  const end = cutoff(week), start = new Date(+end - 7 * 86400000);
  const query = { ...FORMAL_RECEIPT_SCOPE, receivedAt: db.command.gt(start).and(db.command.lte(end)) };
  if (run?.cursor) query._id = db.command.gt(run.cursor);
  const { data: events } = await db.collection("v3EconomicEvents").where(query).orderBy("_id", "asc").limit(limit).get();
  if (events.length && !(await prepareTeamWeek(db,week,now,runtimeContext)).complete)
    return { week, checkedCount:run?.checkedCount || 0, completed:false };
  let count = run?.checkedCount || 0, cursor = run?.cursor || "";
  for (const event of events) {
    const taskId = `V3_TASK:MARKET_FORMAL:${event._id}`;
    const task = await find(db, "v3EconomicTasks", taskId);
    if (!isFormalReceipt(task) || task.kind !== "MARKET_FORMAL" || task.eventId !== event._id
      || !["PENDING", "DONE"].includes(task.status)) fail("V3_FORMAL_TEAM_TASK_INVALID");
    if (task.status === "PENDING") {
      await recordFormalTeamSource({ db, eventId: event._id, runtimeContext });
      await db.collection("v3EconomicTasks").where({ ...FORMAL_RECEIPT_SCOPE, _id: taskId, status: "PENDING" })
        .update({ data: { status: "DONE", completedAt: db.serverDate(), updatedAt: db.serverDate() } });
    }
    await postFormalTeamSource({ db, eventId: event._id, runtimeContext, now });
    count++;
    cursor = event._id;
  }
  const complete = events.length < limit;
  await runTransactionWithRetry(db, async (tx) => {
    const latest = await find(tx, "v3FormalSettlementRuns", runId);
    const ctl = await find(tx, "v3WeeklySettlementControl", controlId);
    if (!isFormalReceipt(ctl) || (ctl.lastFormalTeamWeek || "") !== (control.lastFormalTeamWeek || "")
      || (latest?.cursor || "") !== (run?.cursor || "")) return;
    const fence = await find(tx, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${week}`);
    if (!isFormalReceipt(fence) || fence.status !== "CLOSED" || !Number.isSafeInteger(fence.revision)
      || count > fence.revision || (complete && count !== fence.revision)) fail("V3_FORMAL_TEAM_COUNT_MISMATCH");
    const progress = { cursor, checkedCount: count, status: complete ? "COMPLETE" : "RECONCILING", updatedAt: db.serverDate() };
    if (latest) await tx.collection("v3FormalSettlementRuns").doc(runId).update({ data: progress });
    else await tx.collection("v3FormalSettlementRuns").add({ data: { ...FORMAL_RECEIPT_SCOPE, _id: runId, settlementDate: week, ...progress } });
    if (complete) await tx.collection("v3WeeklySettlementControl").doc(controlId).update({ data: { lastFormalTeamWeek: week } });
  }, { step: "reconcile-formal-team-week" });
  return { week, checkedCount: count, completed: complete };
}
module.exports = { isFormalTeamWeekRuntime, formalTeamCreditFields, postFormalTeamSource, runFormalTeamBatch, reconcileFormalTeamWeek };
