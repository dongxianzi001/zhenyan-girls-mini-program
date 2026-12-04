// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { runTransactionWithRetry } = require("./transaction-retry");

const MEMBERS = "v3EconomicMembers";
const INITIAL_IDENTITIES = "v3InitialMemberIdentities";
const DOMAIN = "V3";

function domainError(code) {
  const error = new Error(code);
  error.code = code;
  error.isBusinessError = true;
  return error;
}

async function findById(transaction, collection, id) {
  const result = await transaction.collection(collection).where({ _id: id }).limit(1).get();
  return result.data[0] || null;
}

// userId is supplied by the server after resolving the authenticated user.
async function ensureV3Member({ db, userId, formal = false }) {
  if (typeof userId !== "string" || !userId.trim() || userId !== userId.trim()) {
    throw domainError("V3_MEMBER_USER_INVALID");
  }
  const memberId = `V3_MEMBER:${userId}`;
  const identityId = `INITIAL_MEMBER:${userId}`;
  const scope = formal ? { fundDomain: "FORMAL", isTestData: false } : {};
  const matchesScope = (row) => formal
    ? row.fundDomain === "FORMAL" && row.isTestData === false
    : row.fundDomain !== "FORMAL" && row.isTestData !== false;
  const createOrRead = async (transaction) => {
    const member = await findById(transaction, MEMBERS, memberId);
    const identity = await findById(transaction, INITIAL_IDENTITIES, identityId);
    if (member || identity) {
      if (!member || !identity || member.domain !== DOMAIN || identity.domain !== DOMAIN
        || !matchesScope(member) || !matchesScope(identity)
        || member.userId !== userId || identity.userId !== userId
        || identity.memberId !== memberId || identity.type !== "INITIAL_MEMBER" || identity.level !== "MEMBER"
        || !identity.createdAt || !identity.effectiveAt
        || !["MEMBER", "DISTRICT", "CITY", "PROVINCE"].includes(member.identityLevel)
        || !Number.isSafeInteger(member.lifetimePerformanceFen) || member.lifetimePerformanceFen < 0) {
        throw domainError("V3_MEMBER_INCONSISTENT");
      }
      return { member, created: false };
    }
    const now = db.serverDate();
    const newMember = { ...scope, _id: memberId, domain: DOMAIN, userId, identityLevel: "MEMBER", lifetimePerformanceFen: 0, createdAt: now, updatedAt: now };
    const initialIdentity = { ...scope, _id: identityId, domain: DOMAIN, userId, memberId, type: "INITIAL_MEMBER", level: "MEMBER", effectiveAt: now, createdAt: now };
    await transaction.collection(MEMBERS).add({ data: newMember });
    await transaction.collection(INITIAL_IDENTITIES).add({ data: initialIdentity });
    return { member: newMember, created: true };
  };
  let result;
  try {
    result = await runTransactionWithRetry(db, createOrRead, { step: "ensure-v3-member" });
  } catch (error) {
    const details = String(error && (error.message || error.errMsg || error.code) || "");
    if (!/duplicate|E11000/i.test(details)) throw error;
    // A concurrent initializer may have committed the deterministic IDs.
    // Re-read in a new transaction; inconsistencies still fail closed.
    result = await runTransactionWithRetry(db, createOrRead, { step: "read-v3-member-after-duplicate" });
  }
  return result.result || result;
}

module.exports = { DOMAIN, MEMBERS, INITIAL_IDENTITIES, ensureV3Member };
