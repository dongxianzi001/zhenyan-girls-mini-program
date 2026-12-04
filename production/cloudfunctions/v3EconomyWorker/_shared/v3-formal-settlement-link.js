// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("crypto");

// Structural evidence only: a matching hash or FORMAL flag does not prove the
// underlying business calculation. A trusted settlement producer must verify
// the original order/relationship/rules before this can authorize any credit.
function formalItemHash(item, digest) {
  return createHash("sha256").update(JSON.stringify(["V3_FORMAL_SETTLEMENT_ITEM_2", digest,
    item.rewardId, item.type, item.beneficiaryMemberId, item.amountFen, item.sourceId, item.ruleVersion, item.sourceEvidenceHash]), "utf8").digest("hex");
}
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
const id = (v) => typeof v === "string" && v.length > 0 && v.length <= 500 && v.trim() === v;
function validFormalSettlementLink({ run, item, credit }) {
  if (!run || !item || !credit || !id(run._id) || !id(item._id) || !id(credit._id)
    || run.domain !== "V3" || run.fundDomain !== "FORMAL" || run.isTestData !== false
    || run.status !== "SETTLEMENT_COMPLETE" || run.snapshotVerified !== true || !date(run.completedAt)
    || !/^[a-f0-9]{64}$/.test(run.snapshotDigest || "") || !Number.isSafeInteger(run.itemCount)
    || run.itemCount < 1 || run.nextIndex !== run.itemCount || !Array.isArray(run.itemHashes)
    || run.itemHashes.length !== run.itemCount) return false;
  if (item.domain !== "V3" || item.fundDomain !== "FORMAL" || item.isTestData !== false
    || item.runId !== run._id || !Number.isSafeInteger(item.index) || item.index < 0 || item.index >= run.itemCount
    || !["DIRECT", "TEAM", "PEER", "NATIONAL"].includes(item.type) || !id(item.rewardId) || !id(item.sourceId)
    || !id(item.beneficiaryMemberId) || !item.beneficiaryMemberId.startsWith("V3_MEMBER:") || item.beneficiaryMemberId.length <= "V3_MEMBER:".length
    || !id(item.ruleVersion) || !Number.isSafeInteger(item.amountFen) || item.amountFen <= 0
    || item.itemHash !== run.itemHashes[item.index] || item.itemHash !== formalItemHash(item, run.snapshotDigest)) return false;
  return credit.domain === "V3" && credit.fundDomain === "FORMAL" && credit.isTestData === false
    && credit.status === "SETTLED" && credit.runId === run._id && credit.itemId === item._id
    && credit.rewardId === item.rewardId && credit.type === item.type && credit.sourceId === item.sourceId
    && credit.beneficiaryMemberId === item.beneficiaryMemberId && credit.amountFen === item.amountFen
    && credit.ruleVersion === item.ruleVersion && credit.itemHash === item.itemHash
    && date(credit.settledAt) && credit.settledAt >= run.completedAt;
}
module.exports = { formalItemHash, validFormalSettlementLink };
