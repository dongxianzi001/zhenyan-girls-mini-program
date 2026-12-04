// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const USERS = "users";
const MAX_REFERRAL_DEPTH = 100;

function toText(value) {
  return value === undefined || value === null ? "" : String(value).trim();
}

async function findUserById(collection, id) {
  const result = await collection.where({ _id: id }).limit(1).get();
  return result.data[0] || null;
}

async function wouldCreateReferralCycle(transaction, userId, referrerUserId) {
  let currentId = toText(referrerUserId);
  const visited = new Set();
  for (let depth = 0; depth < MAX_REFERRAL_DEPTH && currentId; depth += 1) {
    if (currentId === userId || visited.has(currentId)) return true;
    visited.add(currentId);
    const current = await findUserById(transaction.collection(USERS), currentId);
    if (!current || !current.referrerUserId) return false;
    currentId = toText(current.referrerUserId);
  }
  return Boolean(currentId);
}

module.exports = { MAX_REFERRAL_DEPTH, toText, findUserById, wouldCreateReferralCycle };
