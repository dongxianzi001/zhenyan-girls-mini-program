const USERS = "users";
const CANDIDATES = "referralCandidates";
const RELATIONS = "referralRelations";
const { toText, findUserById, wouldCreateReferralCycle } = require("./_shared/referral-safety");

function getTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isNaN(time) ? 0 : time;
}

function maskId(value) {
  const text = toText(value);
  return text.length > 10 ? text.slice(0, 5) + "******" + text.slice(-4) : "***";
}

function logResult(result, userId, referrerUserId, orderId) {
  console.log("[referral-bind]", JSON.stringify({
    result,
    userId: maskId(userId),
    referrerUserId: maskId(referrerUserId),
    orderId: toText(orderId),
    timestamp: new Date().toISOString()
  }));
}

async function bindReferralIfEligible({ db, userId, orderId, orderNo }) {
  const transactionResult = await db.runTransaction(async (transaction) => {
    const user = await findUserById(transaction.collection(USERS), userId);
    if (!user) {
      return { bound: false, reason: "userNotFound" };
    }
    if (user.referrerUserId) {
      return { bound: false, alreadyBound: true, reason: "alreadyBound" };
    }

    const existingRelation = await transaction.collection(RELATIONS).where({ userId }).limit(1).get();
    if (existingRelation.data.length) {
      return { bound: false, alreadyBound: true, reason: "relationExists" };
    }

    const candidateResult = await transaction.collection(CANDIDATES).where({ userId }).limit(1).get();
    const candidate = candidateResult.data[0];
    if (!candidate) {
      return { bound: false, reason: "noCandidate" };
    }
    if (getTime(candidate.expiresAt) <= Date.now()) {
      return { bound: false, reason: "expired" };
    }

    const referrerUserId = toText(candidate.referrerUserId);
    if (!referrerUserId) {
      return { bound: false, reason: "invalidReferrer" };
    }
    if (referrerUserId === userId) {
      return { bound: false, reason: "selfNotAllowed" };
    }

    const referrer = await findUserById(transaction.collection(USERS), referrerUserId);
    if (!referrer || referrer.status !== "active" || referrer.participantStatus === "INACTIVE") {
      return { bound: false, reason: "invalidReferrer" };
    }
    if (await wouldCreateReferralCycle(transaction, userId, referrerUserId)) {
      return { bound: false, reason: "cycleDetected" };
    }

    await transaction.collection(USERS).doc(userId).update({
      data: {
        referrerUserId,
        referralBoundAt: db.serverDate(),
        updatedAt: db.serverDate()
      }
    });
    await transaction.collection(RELATIONS).add({
      data: {
        userId,
        referrerUserId,
        source: "FIRST_PAID_ORDER",
        sourceOrderId: toText(orderId),
        sourceOrderNo: toText(orderNo),
        boundAt: db.serverDate(),
        createdAt: db.serverDate()
      }
    });
    await transaction.collection(CANDIDATES).doc(candidate._id).remove();

    return {
      bound: true,
      referrerUserId,
      referrerNickname: referrer.nickname || "微信用户"
    };
  });

  const result = transactionResult.result || transactionResult;
  logResult(result.reason || (result.bound ? "bound" : "unknown"), userId, result.referrerUserId, orderId);
  return result;
}

async function bindReferralInTransaction({ db, transaction, userId, orderId, orderNo }) {
  const user = await findUserById(transaction.collection(USERS), userId);
  if (!user) return { bound: false, reason: "userNotFound" };
  if (user.referrerUserId) return { bound: false, alreadyBound: true, reason: "alreadyBound" };

  const existingRelation = await transaction.collection(RELATIONS).where({ userId }).limit(1).get();
  if (existingRelation.data.length) return { bound: false, alreadyBound: true, reason: "relationExists" };

  const candidateResult = await transaction.collection(CANDIDATES).where({ userId }).limit(1).get();
  const candidate = candidateResult.data[0];
  if (!candidate) return { bound: false, reason: "noCandidate" };
  if (getTime(candidate.expiresAt) <= Date.now()) return { bound: false, reason: "expired" };

  const referrerUserId = toText(candidate.referrerUserId);
  if (!referrerUserId) return { bound: false, reason: "invalidReferrer" };
  if (referrerUserId === userId) return { bound: false, reason: "selfNotAllowed" };

  const referrer = await findUserById(transaction.collection(USERS), referrerUserId);
  if (!referrer || referrer.status !== "active" || referrer.participantStatus === "INACTIVE") return { bound: false, reason: "invalidReferrer" };
  if (await wouldCreateReferralCycle(transaction, userId, referrerUserId)) return { bound: false, reason: "cycleDetected" };

  await transaction.collection(USERS).doc(userId).update({
    data: { referrerUserId, referralBoundAt: db.serverDate(), updatedAt: db.serverDate() }
  });
  await transaction.collection(RELATIONS).add({
    data: {
      userId,
      referrerUserId,
      source: "FIRST_PAID_ORDER",
      sourceOrderId: toText(orderId),
      sourceOrderNo: toText(orderNo),
      boundAt: db.serverDate(),
      createdAt: db.serverDate()
    }
  });
  await transaction.collection(CANDIDATES).doc(candidate._id).remove();
  return { bound: true, referrerUserId, referrerNickname: referrer.nickname || "" };
}

module.exports = { bindReferralIfEligible, bindReferralInTransaction };
