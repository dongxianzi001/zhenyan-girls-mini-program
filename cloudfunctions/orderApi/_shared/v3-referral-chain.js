// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { MEMBERS, DOMAIN } = require("./v3-member");
const { matchesFundDomain } = require("./v3-formal-order-runtime");
const MAX_ANCESTOR_DEPTH = 100;

function referralError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

// Reads only V3 economic members; callers should freeze the returned chain
// in the same transaction as the verified receipt event.
async function getV3AncestorIds(transaction, buyerMemberId, formal = false) {
  if (typeof buyerMemberId !== "string" || !buyerMemberId.trim() || buyerMemberId !== buyerMemberId.trim()) {
    throw referralError("V3_MEMBER_ID_INVALID");
  }
  const visited = new Set();
  const ancestors = [];
  let currentId = buyerMemberId;
  while (currentId) {
    if (visited.has(currentId)) throw referralError("V3_REFERRAL_CYCLE");
    if (visited.size > MAX_ANCESTOR_DEPTH) throw referralError("V3_REFERRAL_DEPTH_EXCEEDED");
    visited.add(currentId);
    const result = await transaction.collection(MEMBERS).where({ _id: currentId }).limit(1).get();
    const member = result.data[0];
    if (!matchesFundDomain(member, formal) || member.domain !== DOMAIN || member._id !== currentId) {
      throw referralError("V3_REFERRAL_MEMBER_INVALID");
    }
    if (currentId !== buyerMemberId) ancestors.push(currentId);
    const parent = member.referrerMemberId;
    if (parent === undefined || parent === null || parent === "") break;
    if (typeof parent !== "string" || !parent.trim() || parent !== parent.trim()) {
      throw referralError("V3_REFERRAL_MEMBER_INVALID");
    }
    currentId = parent;
  }
  return ancestors;
}

module.exports = { MAX_ANCESTOR_DEPTH, getV3AncestorIds };
