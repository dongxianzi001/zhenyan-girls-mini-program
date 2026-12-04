// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("crypto");
function itemHash(item, snapshotDigest) {
  return createHash("sha256").update(JSON.stringify(["V3_WEEK_SIMULATION_ITEM_2", snapshotDigest, item.rewardId,
    item.type, item.eventId, item.orderId, item.beneficiaryMemberId, item.level, item.amountFen, item.ruleVersion, item.evidenceHash]), "utf8").digest("hex");
}
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());

// Verify the immutable independent event batch and its canonical TEST posting.
// The optional main item ties it to a separately verified legacy snapshot.
function validReadyTeamPosting({ posted, run, item, settlementDate, mainItem }) {
  if (!posted || !run || !item || posted.domain !== "V3" || posted.fundDomain !== "TEST_SIMULATION"
    || posted.isTestData !== true || posted.status !== "SIMULATED_POSTED" || posted.type !== "TEAM"
    || posted.settlementDate !== settlementDate || !date(posted.createdAt)
    || posted._id !== `V3_SIM_WEEK_POSTED:${posted.rewardId}` || posted.rewardId !== `V3_SIM_TEAM:${posted.eventId}:${posted.beneficiaryMemberId}`
    || !Number.isSafeInteger(posted.amountFen) || posted.amountFen < 0
    || run._id !== `V3_SIM_TEAM_EVENT:${settlementDate}:${posted.eventId}` || posted.runId !== run._id
    || run.domain !== "V3" || run.fundDomain !== "TEST_SIMULATION" || run.isTestData !== true
    || run.settlementDate !== settlementDate || run.eventId !== posted.eventId || run.status !== "SIMULATION_COMPLETE"
    || run.snapshotVerified !== true || !date(run.completedAt) || run.completedAt < posted.createdAt
    || !/^[a-f0-9]{64}$/.test(run.eventDigest || "") || !Number.isSafeInteger(run.itemCount) || run.itemCount < 1
    || run.itemCount > 3 || run.nextIndex !== run.itemCount || !Array.isArray(run.itemHashes) || run.itemHashes.length !== run.itemCount
    || item.domain !== "V3" || item.fundDomain !== "TEST_SIMULATION" || item.isTestData !== true || item.status !== "PREPARING"
    || item.runId !== run._id || !Number.isSafeInteger(item.index) || item.index < 0 || item.index >= run.itemCount
    || item._id !== `${run._id}:${item.index}` || posted.itemId !== item._id || item.itemHash !== posted.itemHash
    || run.itemHashes[item.index] !== item.itemHash || itemHash(item, run.eventDigest) !== item.itemHash
    || item.type !== "TEAM" || item.rewardId !== posted.rewardId || item.eventId !== posted.eventId
    || item.beneficiaryMemberId !== posted.beneficiaryMemberId || item.amountFen !== posted.amountFen) return false;
  return !mainItem || (mainItem.type === "TEAM" && mainItem.rewardId === item.rewardId && mainItem.eventId === item.eventId
    && mainItem.orderId === item.orderId && mainItem.beneficiaryMemberId === item.beneficiaryMemberId
    && mainItem.amountFen === item.amountFen && mainItem.level === item.level && mainItem.ruleVersion === item.ruleVersion
    && mainItem.evidenceHash === item.evidenceHash);
}
module.exports = { validReadyTeamPosting };
