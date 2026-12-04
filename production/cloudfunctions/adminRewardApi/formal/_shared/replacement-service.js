// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { toText, findUserById, wouldCreateReferralCycle } = require("./referral-safety");

const USERS = "users";
const RELATIONS = "referralRelations";
const CANDIDATES = "referralCandidates";
const REPLACEMENTS = "replacementRecords";

function participantStatus(user) {
  return user && user.participantStatus === "INACTIVE" ? "INACTIVE" : "ACTIVE";
}

function setWholeObject(db, value) {
  return db.command && typeof db.command.set === "function" ? db.command.set(value) : value;
}

async function findOne(collection, query) {
  const result = await collection.where(query).limit(1).get();
  return result.data[0] || null;
}

async function approveReplacementInTransaction({ db, transaction, record, reviewedBy, reviewRemark }) {
  const policyError = new Error("人员顶替政策尚未确认，暂不能批准");
  policyError.code = "REPLACEMENT_POLICY_UNDECIDED";
  policyError.isBusinessError = true;
  throw policyError;
  if (record.status === "APPROVED") return { replacement: record, idempotent: true };
  if (record.status !== "PENDING") {
    const error = new Error("仅待审核申请可以批准");
    error.code = "REPLACEMENT_NOT_PENDING";
    error.isBusinessError = true;
    throw error;
  }

  const originalUserId = toText(record.originalUserId);
  const replacementUserId = toText(record.replacementUserId);
  const referrerUserId = toText(record.referrerUserId);
  const original = await findUserById(transaction.collection(USERS), originalUserId);
  const replacement = await findUserById(transaction.collection(USERS), replacementUserId);
  const referrer = await findUserById(transaction.collection(USERS), referrerUserId);
  if (referrer && participantStatus(referrer) !== "ACTIVE") {
    const error = new Error("直属上级当前不是有效成员");
    error.code = "REFERRER_NOT_ACTIVE";
    error.isBusinessError = true;
    throw error;
  }
  const fail = (code, message) => {
    const error = new Error(message);
    error.code = code;
    error.isBusinessError = true;
    throw error;
  };

  if (!original || !replacement || !referrer) fail("REPLACEMENT_USER_NOT_FOUND", "顶替关联用户不存在");
  if (originalUserId === replacementUserId) fail("REPLACEMENT_SAME_USER", "原成员与新成员不能是同一用户");
  if (participantStatus(original) !== "ACTIVE") fail("ORIGINAL_NOT_ACTIVE", "原成员当前不是有效成员");
  if (toText(original.referrerUserId) !== referrerUserId) fail("REFERRER_CHANGED", "原成员直属上级已变化，无法审批");
  if (replacement.referrerUserId) fail("REPLACEMENT_ALREADY_BOUND", "新成员已绑定正式推荐关系，不能覆盖");
  if (await findOne(transaction.collection(RELATIONS), { userId: replacementUserId })) fail("REPLACEMENT_RELATION_EXISTS", "新成员已有正式推荐关系，不能覆盖");
  if (await wouldCreateReferralCycle(transaction, replacementUserId, referrerUserId)) fail("REFERRAL_CYCLE_DETECTED", "新绑定会形成推荐关系循环");

  const existingPending = await findOne(transaction.collection(REPLACEMENTS), {
    replacementUserId,
    status: "PENDING"
  });
  if (existingPending && existingPending._id !== record._id) fail("REPLACEMENT_PENDING_EXISTS", "新成员已有待审核顶替申请");
  const candidates = await transaction.collection(CANDIDATES).where({ userId: replacementUserId }).get();

  const now = db.serverDate();
  const beforeSnapshot = {
    original: { userId: originalUserId, participantStatus: participantStatus(original), identityLevel: original.identityLevel || "MEMBER", referrerUserId: original.referrerUserId || "" },
    replacement: { userId: replacementUserId, participantStatus: participantStatus(replacement), identityLevel: replacement.identityLevel || "MEMBER", referrerUserId: replacement.referrerUserId || "" }
  };
  await transaction.collection(USERS).doc(originalUserId).update({
    data: { participantStatus: "INACTIVE", participantStatusChangedAt: now, updatedAt: now }
  });
  await transaction.collection(USERS).doc(replacementUserId).update({
    data: { participantStatus: "ACTIVE", referrerUserId, referralBoundAt: now, updatedAt: now }
  });
  await transaction.collection(RELATIONS).add({
    data: {
      userId: replacementUserId,
      referrerUserId,
      source: "REPLACEMENT_ACTIVATION",
      bindSource: "REPLACEMENT_ACTIVATION",
      replacementRecordId: record._id,
      boundAt: now,
      createdAt: now
    }
  });
  for (const candidate of candidates.data) await transaction.collection(CANDIDATES).doc(candidate._id).remove();

  const afterSnapshot = {
    original: { userId: originalUserId, participantStatus: "INACTIVE", identityLevel: original.identityLevel || "MEMBER", referrerUserId },
    replacement: { userId: replacementUserId, participantStatus: "ACTIVE", identityLevel: replacement.identityLevel || "MEMBER", referrerUserId },
    relationSemantics: { originalChildrenMoved: false, originalChildrenRemainWithUserId: originalUserId },
    businessDelta: { order: 0, performance: 0, reward: 0, wallet: 0, directRewardSequence: 0 }
  };
  const replacementResult = {
    status: "APPROVED",
    reviewedAt: now,
    reviewedBy: toText(reviewedBy),
    reviewRemark: toText(reviewRemark).slice(0, 300),
    beforeSnapshot,
    afterSnapshot,
    updatedAt: now
  };
  const replacementUpdate = Object.assign({}, replacementResult, {
    beforeSnapshot: setWholeObject(db, beforeSnapshot),
    afterSnapshot: setWholeObject(db, afterSnapshot)
  });
  await transaction.collection(REPLACEMENTS).doc(record._id).update({ data: replacementUpdate });
  return { replacement: Object.assign({}, record, replacementResult), original, replacement, beforeSnapshot, afterSnapshot, idempotent: false };
}

module.exports = { participantStatus, approveReplacementInTransaction };
