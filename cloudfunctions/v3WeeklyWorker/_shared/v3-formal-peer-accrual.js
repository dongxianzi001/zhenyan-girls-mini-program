// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("node:crypto");
const { isFormalTeamWeekRuntime, formalTeamCreditFields } = require("./v3-formal-team-post");
const { FORMAL_RECEIPT_SCOPE, isFormalReceipt } = require("./v3-formal-receipt-fence");
const { COLLECTION: TEAM_SOURCES, matchesFormalTeamSource, previewFormalTeamSource, readReceipt } = require("./v3-formal-team-source");
const { findFormalRow: find } = require("./v3-formal-direct-source");
const { resolveV3GradesAt } = require("./v3-grade-history");
const { calculatePeerEligibility } = require("./v3-peer-eligibility");
const { runTransactionWithRetry } = require("./transaction-retry");

const CREDITS = "v3FormalSettlementCredits";
const ACCRUALS = "v3FormalPeerAccruals";
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
const digest = (value) => createHash("sha256").update(value).digest("hex");
function fail(code) { throw Object.assign(new Error(code), { code }); }

function isFormalPeerRuntime(env, context) {
  return env?.V3_FORMAL_PEER_ACCRUAL_RELEASE === "enabled" && isFormalTeamWeekRuntime(env, context);
}

async function verifyTeamPosting(db, teamId, expectedSource) {
  const credit = await find(db, CREDITS, teamId);
  if (!isFormalReceipt(credit) || credit.type !== "TEAM" || credit.status !== "SETTLED" || !date(credit.settledAt)) {
    fail("V3_FORMAL_PEER_TEAM_INVALID");
  }
  const source = await find(db, TEAM_SOURCES, credit.runId);
  const { event, receipt } = await readReceipt(db, credit.sourceId);
  if (!matchesFormalTeamSource(source, expectedSource) || source.walletPostingStatus !== "COMPLETE"
    || !date(source.walletPostedAt) || event.receivedAt > credit.settledAt || source.walletPostedAt < credit.settledAt
    || receipt.evidenceHash !== source.receiptsHash || source.recipients.length > 3) fail("V3_FORMAL_PEER_TEAM_INVALID");
  const fields = source.recipients.map((recipient) => formalTeamCreditFields(source, recipient));
  const matched = fields.find((row) => row._id === teamId);
  if (!matched || Object.entries(matched).some(([key, value]) => credit[key] !== value)
    || JSON.stringify(source.creditIds) !== JSON.stringify(fields.map((row) => row._id))
    || source.postedTotalFen !== fields.reduce((sum, row) => sum + row.amountFen, 0)) fail("V3_FORMAL_PEER_TEAM_INVALID");
  const member = await find(db, "v3EconomicMembers", credit.beneficiaryMemberId);
  const entry = await find(db, "v3FormalWalletEntries", `V3_FORMAL_WALLET_ENTRY:${credit._id}`);
  if (!isFormalReceipt(member) || typeof member.userId !== "string" || !member.userId
    || member._id !== `V3_MEMBER:${member.userId}`
    || !isFormalReceipt(entry) || entry.type !== "REWARD_CREDIT" || entry.rewardType !== "TEAM" || entry.creditId !== teamId
    || entry.memberId !== member._id || entry.userId !== member.userId || entry.walletId !== `V3_FORMAL_WALLET:${member._id}`
    || entry.amountFen !== credit.amountFen || entry.itemHash !== credit.itemHash
    || !Number.isSafeInteger(entry.beforeAvailableFen) || entry.beforeAvailableFen < 0
    || !Number.isSafeInteger(entry.afterAvailableFen) || entry.afterAvailableFen - entry.beforeAvailableFen !== credit.amountFen) {
    fail("V3_FORMAL_PEER_TEAM_INVALID");
  }
  const relation = await find(db, "v3ReferralRelations", `V3_RELATION:${member._id}`);
  if ((member.referrerMemberId || relation) && (!isFormalReceipt(relation) || relation.memberId !== member._id
    || relation.referrerMemberId !== member.referrerMemberId || relation.referrerMemberId === member._id
    || typeof relation.referrerMemberId !== "string" || !relation.referrerMemberId.startsWith("V3_MEMBER:") || !date(relation.boundAt))) {
    fail("V3_PEER_RELATION_INVALID");
  }
  const parentMemberId = relation && relation.boundAt <= credit.settledAt ? relation.referrerMemberId : null;
  const postingEvidenceHash = digest(JSON.stringify([credit._id, credit.itemHash, credit.settledAt.toISOString(),
    entry._id, parentMemberId, parentMemberId ? relation.boundAt.toISOString() : null]));
  return { credit, event, parentMemberId, postingEvidenceHash };
}

// Monthly attribution and eligibility only. Monthly approval and payment
// timing belong to the separate settlement process.
async function deriveFormalPeer({ db, teamId, runtimeContext }) {
  if (typeof teamId !== "string" || !teamId.startsWith("V3_FORMAL_CREDIT:V3_FORMAL_TEAM:")) fail("V3_FORMAL_PEER_TEAM_INVALID");
  const initial = await find(db, CREDITS, teamId);
  if (!isFormalReceipt(initial) || initial.type !== "TEAM" || initial.status !== "SETTLED") fail("V3_FORMAL_PEER_TEAM_INVALID");
  const source = await previewFormalTeamSource({ db, eventId: initial.sourceId, runtimeContext });
  const { credit, event, parentMemberId, postingEvidenceHash } = await verifyTeamPosting(db, teamId, source);
  let decision = { eligible: false, reason: parentMemberId ? "ZERO_TEAM_AMOUNT" : "NO_DIRECT_PARENT" };
  if (parentMemberId && credit.amountFen > 0) {
    const [childGrade, parentGrade] = await resolveV3GradesAt({ db, memberIds: [credit.beneficiaryMemberId, parentMemberId],
      at: credit.settledAt, runtimeContext, includeManualHistory: true, formal: true });
    decision = calculatePeerEligibility({
      team: { ...FORMAL_RECEIPT_SCOPE, id: teamId, type: "TEAM", status: "TEAM_POSTED", amountFen: credit.amountFen,
        beneficiaryMemberId: credit.beneficiaryMemberId, directParentMemberId: parentMemberId,
        receivedAt: event.receivedAt, postedAt: credit.settledAt }, parentMemberId, childGrade, parentGrade
    });
  }
  const accrualId = `V3_FORMAL_PEER_ACCRUAL:${digest(teamId)}`;
  return { decision, source, postingEvidenceHash, accrualId };
}

async function accrueFormalPeer({ db, teamId, runtimeContext }) {
  if (!isFormalPeerRuntime(process.env, runtimeContext)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  const { decision, source, postingEvidenceHash, accrualId } = await deriveFormalPeer({ db, teamId, runtimeContext });
  const execute = async (tx) => {
    const latest = await verifyTeamPosting(tx, teamId, source);
    if (latest.postingEvidenceHash !== postingEvidenceHash) fail("V3_FORMAL_PEER_SOURCE_CHANGED");
    const existing = await find(tx, ACCRUALS, accrualId);
    const status = decision.eligible ? "ACCRUED" : "NOT_ELIGIBLE";
    const data = decision.eligible ? { ...FORMAL_RECEIPT_SCOPE, ...decision, _id: accrualId, type: "PEER",
      status: "ACCRUED", postingEvidenceHash } : null;
    if (latest.credit.peerAccrualStatus === status) {
      const conflict = data ? !existing || Object.entries(data).some(([key, value]) => existing[key] !== value) : Boolean(existing);
      if (conflict || latest.credit.peerAccrualReason !== (decision.reason || "")
        || latest.credit.peerAccrualId !== (data?._id || "")) fail("V3_FORMAL_PEER_ACCRUAL_CONFLICT");
      return { created: false, status };
    }
    if (latest.credit.peerAccrualStatus !== "PENDING" || existing) fail("V3_FORMAL_PEER_ACCRUAL_CONFLICT");
    if (data) await tx.collection(ACCRUALS).add({ data: { ...data, createdAt: db.serverDate() } });
    const updated = await tx.collection(CREDITS).doc(teamId).update({ data: {
      peerAccrualStatus: status, peerAccrualId: data?._id || "", peerAccrualReason: decision.reason || "",
      peerAccrualCheckedAt: db.serverDate()
    } });
    if (updated?.stats && updated.stats.updated !== 1) fail("V3_FORMAL_PEER_ACCRUAL_CONFLICT");
    return { created: Boolean(data), status };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-formal-peer-accrual" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error?.message || error?.errMsg || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-formal-peer-accrual-recheck" });
  }
  return result?.result ?? result;
}

async function runFormalPeerBatch({ db, runtimeContext, maxCredits = 5 }) {
  if (!isFormalPeerRuntime(process.env, runtimeContext)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  if (!Number.isSafeInteger(maxCredits) || maxCredits < 1 || maxCredits > 10) fail("V3_FORMAL_PEER_BATCH_INVALID");
  const scope = { ...FORMAL_RECEIPT_SCOPE, type: "TEAM", status: "SETTLED", peerAccrualStatus: "PENDING" };
  const result = await db.collection(CREDITS).where(scope).orderBy("peerAccrualAttempts", "asc")
    .orderBy("settledAt", "asc").orderBy("_id", "asc").limit(maxCredits).get();
  const summary = { accrued: 0, notEligible: 0, pending: 0, errorCodes: {} };
  for (const credit of result.data) {
    try {
      const outcome = await accrueFormalPeer({ db, teamId: credit._id, runtimeContext });
      if (outcome.created) summary.accrued++;
      if (outcome.status === "NOT_ELIGIBLE") summary.notEligible++;
    } catch (error) {
      const code = /^[A-Z0-9_]{1,80}$/.test(error?.code || "") ? error.code : "V3_FORMAL_PEER_ACCRUAL_FAILED";
      summary.pending++;
      summary.errorCodes[code] = (summary.errorCodes[code] || 0) + 1;
      try {
        await db.collection(CREDITS).where({ ...scope, _id: credit._id }).update({ data: {
          peerAccrualAttempts: db.command.inc(1), lastPeerAccrualError: code, lastPeerAccrualAttemptAt: db.serverDate()
        } });
      } catch (_) {
        summary.errorCodes.V3_FORMAL_PEER_AUDIT_FAILED = (summary.errorCodes.V3_FORMAL_PEER_AUDIT_FAILED || 0) + 1;
      }
    }
  }
  return summary;
}

module.exports = { isFormalPeerRuntime, accrueFormalPeer, runFormalPeerBatch, deriveFormalPeer };
