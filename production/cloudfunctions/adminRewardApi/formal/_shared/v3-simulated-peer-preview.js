// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { itemHash } = require("./v3-weekly-snapshot-stage");
const { resolveV3GradesAt } = require("./v3-grade-history");
const { calculateSimulatedPeerEligibility } = require("./v3-peer-eligibility");
const { validReadyTeamPosting } = require("./v3-weekly-team-ready-proof");
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// Read-only TEST demonstration. A simulated TEAM record is never a formal TEAM posting.
async function previewSimulatedPeer({ db, postedId, runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (typeof postedId !== "string" || !postedId.startsWith("V3_SIM_WEEK_POSTED:V3_SIM_TEAM:") || postedId.length > 500) fail("V3_PEER_SOURCE_INVALID");
  const posted = await find(db, "v3SimulatedWeeklyPosted", postedId);
  if (!posted || posted.domain !== "V3" || posted.fundDomain !== "TEST_SIMULATION" || posted.isTestData !== true
    || posted.status !== "SIMULATED_POSTED" || posted.type !== "TEAM" || !date(posted.createdAt)
    || !Number.isSafeInteger(posted.amountFen) || posted.amountFen < 0
    || postedId !== `V3_SIM_WEEK_POSTED:${posted.rewardId}`) fail("V3_PEER_SOURCE_INVALID");
  const independent = posted.runId === `V3_SIM_TEAM_EVENT:${posted.settlementDate}:${posted.eventId}`;
  // This preview also runs inside the PEER posting transaction. CloudBase can
  // report TransactionBusy for concurrent reads on one transaction.
  const run = await find(db, independent ? "v3SimulatedTeamEventRuns" : "v3SimulatedWeeklyRuns", posted.runId);
  const item = await find(db, independent ? "v3SimulatedTeamEventItems" : "v3SimulatedWeeklyItems", posted.itemId);
  const event = await find(db, "v3EconomicEvents", posted.eventId);
  const member = await find(db, "v3EconomicMembers", posted.beneficiaryMemberId);
  const relation = await find(db, "v3ReferralRelations", `V3_RELATION:${posted.beneficiaryMemberId}`);
  if (independent ? !validReadyTeamPosting({ posted, run, item, settlementDate: posted.settlementDate })
    : (!run || run.domain !== "V3" || run.fundDomain !== "TEST_SIMULATION" || run.isTestData !== true
    || run.status !== "SIMULATION_COMPLETE" || run.snapshotVerified !== true || run.settlementDate !== posted.settlementDate
    || run._id !== `V3_SIM_WEEK:${posted.settlementDate}` || !/^[a-f0-9]{64}$/.test(run.snapshotDigest || "")
    || !Number.isSafeInteger(run.itemCount) || run.nextIndex !== run.itemCount || !Array.isArray(run.itemHashes)
    || run.itemHashes.length !== run.itemCount || !date(run.completedAt) || run.completedAt < posted.createdAt
    || !item || item.domain !== "V3" || item.fundDomain !== "TEST_SIMULATION" || item.isTestData !== true
    || item.runId !== run._id || item.status !== "PREPARING" || !Number.isSafeInteger(item.index) || item.index < 0 || item.index >= run.itemCount
    || item._id !== `V3_SIM_WEEK_ITEM:${posted.settlementDate}:${item.index}` || item.itemHash !== posted.itemHash
    || item.itemHash !== run.itemHashes[item.index] || itemHash(item, run.snapshotDigest) !== item.itemHash
    || item.rewardId !== posted.rewardId || item.rewardId !== `V3_SIM_TEAM:${item.eventId}:${item.beneficiaryMemberId}`
    || item.type !== posted.type || item.eventId !== posted.eventId
    || item.beneficiaryMemberId !== posted.beneficiaryMemberId || item.amountFen !== posted.amountFen)) fail("V3_PEER_SOURCE_INVALID");
  if (!event || event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || event.baseline !== "V3-BUSINESS-BASELINE-20261031-REV2" || event._id !== `ORDER_RECEIVED:${event.orderId}`
    || event._id !== posted.eventId || !date(event.receivedAt) || event.receivedAt > posted.createdAt
    || !Array.isArray(event.ancestorMemberIds) || !event.ancestorMemberIds.includes(posted.beneficiaryMemberId)) fail("V3_PEER_SOURCE_INVALID");
  if (!member || member.domain !== "V3" || member._id !== posted.beneficiaryMemberId) fail("V3_PEER_RELATION_INVALID");
  if (!relation && !member.referrerMemberId) return { eligible: false, reason: "NO_DIRECT_PARENT", fundDomain: "TEST_SIMULATION", isTestData: true, status: "PREVIEW_ONLY" };
  if (!relation || relation.domain !== "V3" || relation.memberId !== member._id || relation.referrerMemberId !== member.referrerMemberId
    || !date(relation.boundAt) || relation.boundAt > posted.createdAt) fail("V3_PEER_RELATION_INVALID");
  const parentMemberId = relation.referrerMemberId;
  if (posted.amountFen === 0) return { eligible: false, reason: "ZERO_TEAM_AMOUNT", fundDomain: "TEST_SIMULATION", isTestData: true, status: "PREVIEW_ONLY" };
  const [childGrade, parentGrade] = await resolveV3GradesAt({ db, memberIds: [member._id, parentMemberId],
    at: posted.createdAt, runtimeContext, includeManualHistory: true });
  return calculateSimulatedPeerEligibility({ team: { id: posted._id, type: posted.type, status: posted.status, domain: posted.domain,
    fundDomain: posted.fundDomain, isTestData: posted.isTestData, beneficiaryMemberId: member._id, directParentMemberId: parentMemberId,
    amountFen: posted.amountFen, receivedAt: event.receivedAt, postedAt: posted.createdAt }, parentMemberId, childGrade, parentGrade });
}
module.exports = { previewSimulatedPeer };
