// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { MEMBERS, INITIAL_IDENTITIES, DOMAIN } = require("./v3-member");
const { getV3AncestorIds } = require("./v3-referral-chain");
const { matchesFundDomain } = require("./v3-formal-order-runtime");

const CANDIDATES = "v3ReferralCandidates";
const RELATIONS = "v3ReferralRelations";

function fail(code) { const error = new Error(code); error.code = code; throw error; }
async function find(transaction, collection, id) {
  const result = await transaction.collection(collection).where({ _id: id }).limit(1).get();
  return result.data[0] || null;
}
function validDate(value) {
  return value instanceof Date && Number.isFinite(value.getTime());
}
async function validMember(transaction, memberId, receivedAt, formal) {
  const member = await find(transaction, MEMBERS, memberId);
  if (!matchesFundDomain(member, formal) || member.domain !== DOMAIN || typeof member.userId !== "string" || !member.userId
    || memberId !== `V3_MEMBER:${member.userId}`) fail("V3_REFERRAL_MEMBER_INVALID");
  const proof = await find(transaction, INITIAL_IDENTITIES, `INITIAL_MEMBER:${member.userId}`);
  if (!matchesFundDomain(proof, formal) || proof.domain !== DOMAIN || proof.memberId !== memberId || proof.userId !== member.userId
    || proof.type !== "INITIAL_MEMBER" || proof.level !== "MEMBER"
    || !validDate(proof.createdAt) || !validDate(proof.effectiveAt) || proof.effectiveAt > receivedAt) fail("V3_REFERRAL_MEMBER_INVALID");
  return member;
}

// Internal only: the caller must verify the receipt and call this in its transaction.
async function bindV3ReferralAtReceipt({ transaction, db, orderId, receiptOrder, formal = false }) {
  if (typeof orderId !== "string" || !orderId.trim() || orderId !== orderId.trim()) fail("V3_RECEIPT_INVALID");
  const order = receiptOrder || await find(transaction, "orders", orderId);
  if (!matchesFundDomain(order, formal) || order._id !== orderId || order.economicDomain !== DOMAIN || order.status !== "RECEIVED"
    || !validDate(order.receivedAt) || typeof order.buyerMemberId !== "string" || !order.buyerMemberId) fail("V3_RECEIPT_INVALID");
  const buyer = await validMember(transaction, order.buyerMemberId, order.receivedAt, formal);
  if (buyer.userId !== order.buyerUserId) fail("V3_REFERRAL_MEMBER_INVALID");
  const relationId = `V3_RELATION:${buyer._id}`;
  const relation = await find(transaction, RELATIONS, relationId);
  if (buyer.referrerMemberId || relation) {
    if (!matchesFundDomain(relation, formal) || relation.domain !== DOMAIN || relation.memberId !== buyer._id
      || !buyer.referrerMemberId || buyer.referrerMemberId !== relation.referrerMemberId) fail("V3_REFERRAL_INCONSISTENT");
    return { bound: false, reason: "ALREADY_BOUND", referrerMemberId: relation.referrerMemberId };
  }
  const candidate = await find(transaction, CANDIDATES, `V3_CANDIDATE:${buyer._id}`);
  if (!candidate) {
    // Candidate writers update this same member inside their transaction.
    await transaction.collection(MEMBERS).doc(buyer._id).update({ data: { referralFenceAt: db.serverDate() } });
    return { bound: false, reason: "NO_CANDIDATE" };
  }
  if (!matchesFundDomain(candidate, formal) || candidate.domain !== DOMAIN || candidate.memberId !== buyer._id
    || typeof candidate.referrerMemberId !== "string" || !candidate.referrerMemberId.trim()
    || candidate.referrerMemberId !== candidate.referrerMemberId.trim()
    || !validDate(candidate.createdAt) || !validDate(candidate.updatedAt)
    || candidate.updatedAt.getTime() < candidate.createdAt.getTime()
    || candidate.updatedAt.getTime() > order.receivedAt.getTime()) fail("V3_REFERRAL_CANDIDATE_INVALID");
  if (candidate.referrerMemberId === buyer._id) fail("V3_REFERRAL_CYCLE");
  const prior = await transaction.collection("orders").where({ economicDomain: DOMAIN, buyerMemberId: buyer._id,
    status: "RECEIVED", ...(formal ? { fundDomain: "FORMAL", isTestData: false } : {}) }).limit(2).get();
  if (prior.data.some(row => row._id !== orderId && matchesFundDomain(row, formal))) fail("REFERRAL_RECEIPT_REVIEW_REQUIRED");
  await validMember(transaction, candidate.referrerMemberId, order.receivedAt, formal);
  const chain = await getV3AncestorIds(transaction, candidate.referrerMemberId, formal);
  if (chain.includes(buyer._id)) fail("V3_REFERRAL_CYCLE");
  const timestamp = db.serverDate();
  await transaction.collection(MEMBERS).doc(buyer._id).update({ data: { referrerMemberId: candidate.referrerMemberId, referralBoundAt: timestamp, updatedAt: timestamp } });
  const fund = formal ? { fundDomain: "FORMAL", isTestData: false } : {};
  await transaction.collection(RELATIONS).add({ data: { ...fund, _id: relationId, domain: DOMAIN, memberId: buyer._id,
    referrerMemberId: candidate.referrerMemberId, sourceOrderId: orderId, boundAt: timestamp } });
  return { bound: true, referrerMemberId: candidate.referrerMemberId };
}

module.exports = { CANDIDATES, RELATIONS, bindV3ReferralAtReceipt };
