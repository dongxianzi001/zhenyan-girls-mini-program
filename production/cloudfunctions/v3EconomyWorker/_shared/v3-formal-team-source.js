// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("node:crypto");
const { isFormalOrderRuntime } = require("./v3-formal-order-runtime");
const { isFormalReceipt, FORMAL_RECEIPT_SCOPE } = require("./v3-formal-receipt-fence");
const { deriveFormalDirectSource, readFormalDirectEvidence, findFormalRow: find } = require("./v3-formal-direct-source");
const { resolveV3GradesAt } = require("./v3-grade-history");
const { eligiblePurchaseMarkets } = require("./v3-simulated-markets");
const { calculateTeamRewardFen } = require("./v3-team-peer-reward");
const { V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");
const { weeklySettlementDate } = require("./v3-weekly-period");
const { receiptMonth } = require("./v3-receipt-month-fence");
const { runTransactionWithRetry } = require("./transaction-retry");

const COLLECTION = "v3FormalTeamSources";
function fail(code) { throw Object.assign(new Error(code), { code }); }
const recipientKey = (recipients) => Array.isArray(recipients)
  ? JSON.stringify(recipients.map((row) => [row?.memberId, row?.level, row?.amountFen])) : "";

function matchesFormalTeamSource(row, snapshot) {
  const { receivedAt, recipients, ...fields } = snapshot;
  return Boolean(row && Object.entries(fields).every(([key, value]) => row[key] === value)
    && row.receivedAt?.getTime?.() === receivedAt.getTime() && recipientKey(row.recipients) === recipientKey(recipients));
}

async function readReceipt(db, eventId) {
  const event = await find(db, "v3EconomicEvents", eventId);
  if (!isFormalReceipt(event)) fail("V3_FORMAL_TEAM_SOURCE_INVALID");
  const source = await readFormalDirectEvidence(db, event);
  const receipt = deriveFormalDirectSource(source);
  if (!receipt) fail("V3_FORMAL_TEAM_SOURCE_INVALID");
  const eligible = event.performanceConfigSnapshot?.teamPerformanceEligible;
  if (typeof eligible !== "boolean" || eligible !== source.order.performanceConfigSnapshot?.teamPerformanceEligible) {
    fail("V3_FORMAL_TEAM_SOURCE_INVALID");
  }
  return { event, receipt, eligible };
}

// Grades come from completed history as of receipt, including its frozen
// buyer. A deferred market exception is raised before any snapshot is written.
async function previewFormalTeamSource({ db, eventId, runtimeContext = {} }) {
  if (!isFormalOrderRuntime(process.env, runtimeContext)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  const { event, receipt, eligible } = await readReceipt(db, eventId);
  const grades = eligible ? await resolveV3GradesAt({ db, memberIds: [event.buyerMemberId, ...event.ancestorMemberIds],
    at: event.receivedAt, runtimeContext, formal: true }) : [];
  const recipients = eligiblePurchaseMarkets(grades).map(({ memberId, level }) => ({
    memberId, level, amountFen: calculateTeamRewardFen(event.amountFen, level)
  }));
  const week = weeklySettlementDate(event.receivedAt);
  const month = receiptMonth(event.receivedAt);
  const sourceEvidenceHash = createHash("sha256").update(JSON.stringify([
    "V3_FORMAL_TEAM_SOURCE_1", receipt.evidenceHash, week, month, eligible, V3_FINANCE_RULE_VERSION,
    grades.map((grade) => [grade.memberId, grade.level, grade.effectiveAt.toISOString(), grade.source, grade.grantId]),
    recipients.map((row) => [row.memberId, row.level, row.amountFen])
  ])).digest("hex");
  return { ...FORMAL_RECEIPT_SCOPE, _id: `V3_FORMAL_TEAM_SOURCE:${eventId}`, eventId, orderId: event.orderId,
    buyerMemberId: event.buyerMemberId, receivedAt: event.receivedAt, amountFen: event.amountFen, eligible,
    week, month, receiptsHash: receipt.evidenceHash, sourceEvidenceHash, recipients, ruleVersion: V3_FINANCE_RULE_VERSION };
}

async function recordFormalTeamSource({ db, eventId, runtimeContext }) {
  const snapshot = await previewFormalTeamSource({ db, eventId, runtimeContext });
  const execute = async (tx) => {
    const latest = await readReceipt(tx, eventId);
    if (latest.receipt.evidenceHash !== snapshot.receiptsHash) fail("V3_FORMAL_TEAM_SOURCE_CHANGED");
    const previous = await find(tx, COLLECTION, snapshot._id);
    if (previous) {
      if (!matchesFormalTeamSource(previous, snapshot)) {
        fail("V3_FORMAL_TEAM_SOURCE_CHANGED");
      }
      return { created: false, sourceId: snapshot._id, recipientCount: snapshot.recipients.length };
    }
    await tx.collection(COLLECTION).add({ data: { ...snapshot, walletPostingStatus: "PENDING", postingAttempts: 0, createdAt: db.serverDate() } });
    return { created: true, sourceId: snapshot._id, recipientCount: snapshot.recipients.length };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-formal-team-source" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error?.message || error?.errMsg || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-formal-team-source-recheck" });
  }
  return result?.result ?? result;
}

module.exports = { COLLECTION, matchesFormalTeamSource, readReceipt, previewFormalTeamSource, recordFormalTeamSource };
