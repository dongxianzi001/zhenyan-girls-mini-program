// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { calculateDirectRewardFen, V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const { weeklySettlementDate } = require("./v3-weekly-period");
const { cutoff } = require("./v3-receipt-week-fence");
const { validFormalSettlementLink } = require("./v3-formal-settlement-link");
const { validFormalPaymentEvidence } = require("./v3-formal-payment");
const { directEvidenceHash } = require("./v3-weekly-evidence");
const { createHash } = require("node:crypto");

const baseline = "V3-BUSINESS-BASELINE-20261031-REV2";
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
const formal = (row) => row && row.domain === "V3" && row.fundDomain === "FORMAL" && row.isTestData === false;
async function findFormalRow(db, name, id) {
  if (typeof id !== "string" || !id || id.trim() !== id || id.length > 500) return null;
  return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null;
}

async function readFormalDirectEvidence(db, event) {
  const order = await findFormalRow(db, "orders", event?.orderId);
  const payment = await findFormalRow(db, "v3FormalPaymentEvidence", order?.paymentReview?.evidenceId);
  const buyer = await findFormalRow(db, "v3EconomicMembers", event?.buyerMemberId);
  const buyerIdentity = buyer && await findFormalRow(db, "v3InitialMemberIdentities", `INITIAL_MEMBER:${buyer.userId}`);
  const relation = buyer && await findFormalRow(db, "v3ReferralRelations", `V3_RELATION:${buyer._id}`);
  const beneficiary = await findFormalRow(db, "v3EconomicMembers", event?.ancestorMemberIds?.[0]);
  const beneficiaryIdentity = beneficiary && await findFormalRow(db, "v3InitialMemberIdentities", `INITIAL_MEMBER:${beneficiary.userId}`);
  return { order, event, payment, buyer, buyerIdentity, beneficiary, beneficiaryIdentity, relation };
}
function memberValid(member, identity, memberId, at) {
  return formal(member) && formal(identity)
    && member._id === memberId && typeof member.userId === "string" && member.userId.trim() === member.userId && member.userId
    && memberId === `V3_MEMBER:${member.userId}` && identity._id === `INITIAL_MEMBER:${member.userId}`
    && identity.userId === member.userId && identity.memberId === memberId && identity.type === "INITIAL_MEMBER"
    && identity.level === "MEMBER" && date(identity.effectiveAt) && identity.effectiveAt <= at;
}

function deriveFormalDirectSource({ order, event, payment, buyer, buyerIdentity, beneficiary, beneficiaryIdentity, relation }) {
  if (!formal(event) || !formal(payment) || !order) return null;
  const known = isKnownPackageOrder(order, event);
  const eligible = event.rewardConfigSnapshot?.directEligible;
  if (order.economicDomain !== "V3" || order.fundDomain !== "FORMAL" || order.isTestData !== false
    || order.businessBaseline !== baseline || event.baseline !== baseline
    || !isValidReceiptEvidence({ order, event }) || !date(order.paidAt) || order.paidAt > order.shippedAt
    || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId
    || !Number.isSafeInteger(event.amountFen) || event.amountFen <= 0
    || order.goodsAmountFen !== event.amountFen || order.payAmountFen !== event.amountFen || order.freightFen !== 0
    || typeof eligible !== "boolean" || order.rewardConfigSnapshot?.directEligible !== eligible
    || (known ? !eligible : !isConfiguredPackageOrder(order, event))) return null;
  if (!validFormalPaymentEvidence(order, payment) || payment.confirmedAt > order.shippedAt) return null;
  const at = event.receivedAt;
  const ancestors = event.ancestorMemberIds;
  if (!Array.isArray(ancestors) || ancestors.some((id) => typeof id !== "string" || !id.startsWith("V3_MEMBER:") || id.trim() !== id)
    || new Set(ancestors).size !== ancestors.length || ancestors.includes(event.buyerMemberId)
    || !memberValid(buyer, buyerIdentity, event.buyerMemberId, at) || buyer.userId !== event.buyerUserId) return null;
  let effectiveRelation = null;
  if (buyer.referrerMemberId || relation) {
    if (!formal(relation) || relation._id !== `V3_RELATION:${buyer._id}`
      || relation.memberId !== buyer._id || !buyer.referrerMemberId || relation.referrerMemberId !== buyer.referrerMemberId
      || !date(relation.boundAt)) return null;
    if (relation.boundAt <= at || relation.sourceOrderId === order._id) effectiveRelation = relation;
  }
  const referrerId = effectiveRelation?.referrerMemberId || null;
  if ((ancestors[0] || null) !== referrerId
    || (referrerId && !memberValid(beneficiary, beneficiaryIdentity, referrerId, at))) return null;
  if ((order.economicExclusion || event.economicExclusion) && (referrerId || ancestors.length
    || order.economicExclusion !== "V3_UNPAID_ACCEPTANCE:" + order._id || order.economicExclusion !== event.economicExclusion)) return null;
  const beneficiaryMemberId = eligible ? referrerId : null;
  const amountFen = beneficiaryMemberId ? calculateDirectRewardFen(event.amountFen) : 0;
  const evidenceHash = createHash("sha256").update(JSON.stringify([
    "V3_FORMAL_DIRECT_SOURCE_1", directEvidenceHash(event, order), event.receiptTrigger || null,
    payment._id, payment.confirmedAt.toISOString(), payment.confirmedBy, payment.transactionHash, payment.reviewVersion,
    buyerIdentity.effectiveAt.toISOString(), effectiveRelation ? [effectiveRelation._id, effectiveRelation.sourceOrderId,
      effectiveRelation.boundAt.toISOString(), beneficiaryIdentity.effectiveAt.toISOString()] : null
  ])).digest("hex");
  return { beneficiaryMemberId, amountFen, evidenceHash, boundAt: effectiveRelation?.boundAt || null };
}

// Verify the original evidence again when moving the approved item into money.
function validFormalDirectCredit({ run, item, credit, ...source }) {
  if (!validFormalSettlementLink({ run, item, credit }) || item.type !== "DIRECT"
    || item.ruleVersion !== V3_FINANCE_RULE_VERSION) return false;
  const result = deriveFormalDirectSource(source);
  if (!result?.beneficiaryMemberId || result.boundAt > run.completedAt) return false;
  const week = weeklySettlementDate(source.event.receivedAt);
  const rewardId = `V3_FORMAL_DIRECT:${source.event._id}`;
  return run.settlementDate === week && run.completedAt.getTime() >= cutoff(week).getTime() + 2 * 3600000
    && item.rewardId === rewardId && item.sourceId === source.event._id && credit._id === `V3_FORMAL_CREDIT:${rewardId}`
    && item.beneficiaryMemberId === result.beneficiaryMemberId && item.amountFen === result.amountFen
    && item.sourceEvidenceHash === result.evidenceHash;
}
module.exports = { deriveFormalDirectSource, validFormalDirectCredit, findFormalRow, readFormalDirectEvidence };
