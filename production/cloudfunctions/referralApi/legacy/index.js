const { legacyWhere } = require("./legacy-commerce-scope");
const cloud = require("wx-server-sdk");
const { resolveWechatOpenId, assertWechatUserIdentity } = require("./_shared/wechat-identity");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const USERS = "users";
const ORDERS = "orders";
const CANDIDATES = "referralCandidates";
const RELATIONS = "referralRelations";
const REFERRAL_CANDIDATE_DAYS = 30;
const MAX_PAGE_SIZE = 50;
const INVITE_WINDOW_CLOSED_ORDER_STATUSES = [
  "PAID",
  "SHIPPED",
  "RECEIVED",
  "REFUND_REVIEW",
  "REFUND_PENDING",
  "REFUNDED"
];

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }
function createBusinessError(code, message) { const error = new Error(message); error.isBusinessError = true; error.code = code; return error; }
function getParams(event) { return event.data && typeof event.data === "object" ? Object.assign({}, event, event.data) : event; }

function getOpenid() {
  return resolveWechatOpenId(cloud, createBusinessError);
}

function normalizePage(value, fallback) {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : fallback;
}

function getTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isNaN(time) ? 0 : time;
}

function normalizeInviteCode(value) {
  const inviteCode = String(value || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{8,12}$/.test(inviteCode)) {
    throw createBusinessError("INVALID_REQUEST", "邀请码格式无效");
  }
  return inviteCode;
}

async function getCurrentUser() {
  const openid = getOpenid();
  const result = await db.collection(USERS).where({ openid }).limit(1).get();
  const user = result.data[0];
  if (!user) throw createBusinessError("USER_NOT_FOUND", "用户资料不存在，请重新进入小程序后重试");
  return assertWechatUserIdentity(user, openid, createBusinessError);
}

async function getUserByInviteCode(inviteCode) {
  const result = await db.collection(USERS).where({ inviteCode }).limit(1).get();
  return result.data[0] || null;
}

async function getUserById(userId) {
  const result = await db.collection(USERS).where({ _id: userId }).limit(1).get();
  return result.data[0] || null;
}

function publicUser(user) {
  return user ? {
    nickname: user.nickname || "微信用户",
    avatarUrl: user.avatarUrl || ""
  } : null;
}

function toCandidate(referrer, candidate) {
  if (!referrer || !candidate || getTime(candidate.expiresAt) <= Date.now()) return null;
  return Object.assign({ referrerUserId: referrer._id, expiresAt: candidate.expiresAt }, publicUser(referrer));
}

async function hasEffectivePaidBusiness(database, openid) {
  const result = await database.collection(ORDERS).where(legacyWhere(db, {
    openid,
    status: db.command.in(INVITE_WINDOW_CLOSED_ORDER_STATUSES)
  })).limit(1).get();
  return result.data.length > 0;
}

function inviteWindowClosedError() {
  return createBusinessError("INVITE_WINDOW_CLOSED", "您的推荐关系确认期已结束，无法再填写邀请码");
}

async function acceptInvite(params) {
  const inviteCode = normalizeInviteCode(params.inviteCode);
  const currentUser = await getCurrentUser();
  if (currentUser.participantStatus === "INACTIVE") throw createBusinessError("PARTICIPANT_INACTIVE", "已退出成员不能建立新的推广关系");
  if (currentUser.referrerUserId) throw createBusinessError("REFERRAL_ALREADY_BOUND", "您已绑定推荐关系");
  if (await hasEffectivePaidBusiness(db, currentUser.openid)) throw inviteWindowClosedError();

  const referrer = await getUserByInviteCode(inviteCode);
  if (referrer && referrer.participantStatus === "INACTIVE") {
    throw createBusinessError("REFERRAL_INVITE_INACTIVE", "该推荐人当前不可参与新的推广绑定");
  }
  if (!referrer || referrer.status !== "active") throw createBusinessError("REFERRAL_INVITE_INVALID", "邀请码无效或推荐人不可用");
  if (referrer._id === currentUser._id) throw createBusinessError("REFERRAL_SELF_NOT_ALLOWED", "不能使用自己的邀请码");

  const expiresAt = new Date(Date.now() + REFERRAL_CANDIDATE_DAYS * 24 * 60 * 60 * 1000);
  const transactionResult = await db.runTransaction(async (transaction) => {
    const latestUserResult = await transaction.collection(USERS).where({ _id: currentUser._id }).limit(1).get();
    const latestUser = latestUserResult.data[0];
    const latestReferrerResult = await transaction.collection(USERS).where({ _id: referrer._id }).limit(1).get();
    const latestReferrer = latestReferrerResult.data[0];
    if (!latestReferrer || latestReferrer.status !== "active" || latestReferrer.participantStatus === "INACTIVE") {
      throw createBusinessError("REFERRAL_INVITE_INACTIVE", "该推荐人当前不可参与新的推广绑定");
    }
    if (!latestUser) throw createBusinessError("USER_NOT_FOUND", "用户资料不存在");
    if (latestUser.referrerUserId) throw createBusinessError("REFERRAL_ALREADY_BOUND", "您已绑定推荐关系");
    if (await hasEffectivePaidBusiness(transaction, latestUser.openid)) throw inviteWindowClosedError();

    const candidateResult = await transaction.collection(CANDIDATES).where({ userId: currentUser._id }).limit(1).get();
    const candidateData = {
      referrerUserId: referrer._id,
      inviteCode,
      receivedAt: db.serverDate(),
      expiresAt,
      updatedAt: db.serverDate()
    };
    if (candidateResult.data[0]) {
      await transaction.collection(CANDIDATES).doc(candidateResult.data[0]._id).update({ data: candidateData });
      return Object.assign({ _id: candidateResult.data[0]._id, userId: currentUser._id }, candidateData);
    }
    const addResult = await transaction.collection(CANDIDATES).add({
      data: Object.assign({ userId: currentUser._id, createdAt: db.serverDate() }, candidateData)
    });
    return Object.assign({ _id: addResult._id, userId: currentUser._id }, candidateData);
  });
  const candidate = transactionResult.result || transactionResult;
  return { candidate: toCandidate(referrer, candidate) };
}

async function getMyReferralInfo() {
  const user = await getCurrentUser();
  const [directCountResult, hasPaidBusiness] = await Promise.all([
    db.collection(RELATIONS).where({ referrerUserId: user._id }).count(),
    hasEffectivePaidBusiness(db, user.openid)
  ]);
  const canAcceptInvite = !user.referrerUserId && !hasPaidBusiness && user.participantStatus !== "INACTIVE";
  let referrer = null;
  let candidate = null;

  if (user.referrerUserId) {
    const referrerUser = await getUserById(user.referrerUserId);
    referrer = referrerUser ? Object.assign({ boundAt: user.referralBoundAt }, publicUser(referrerUser)) : null;
  } else if (canAcceptInvite) {
    const candidateResult = await db.collection(CANDIDATES).where({ userId: user._id }).limit(1).get();
    const storedCandidate = candidateResult.data[0];
    if (storedCandidate && getTime(storedCandidate.expiresAt) > Date.now()) {
      candidate = toCandidate(await getUserById(storedCandidate.referrerUserId), storedCandidate);
    }
  }

  return {
    inviteCode: user.inviteCode || "",
    referrer,
    candidate,
    canAcceptInvite,
    directCount: directCountResult.total
  };
}

async function getMyInviteQrCode() {
  const user = await getCurrentUser();
  if (user.participantStatus === "INACTIVE") {
    throw createBusinessError("PARTICIPANT_INACTIVE", "当前账号已退出经营体系，不能生成新的邀请二维码");
  }
  if (user.inviteQrFileId) return { fileID: user.inviteQrFileId };
  if (!user.inviteCode) throw createBusinessError("INVITE_CODE_MISSING", "邀请码尚未生成，请稍后重试");
  const response = await cloud.openapi.wxacode.getUnlimited({
    scene: `inviteCode=${user.inviteCode}`,
    page: "pages/home/index",
    checkPath: false,
    width: 430
  });
  const buffer = response && (response.buffer || response);
  if (!buffer) throw createBusinessError("QR_CODE_FAILED", "邀请二维码生成失败");
  const uploaded = await cloud.uploadFile({ cloudPath: `invite-qrcodes/${user._id}.png`, fileContent: buffer });
  await db.collection(USERS).doc(user._id).update({ data: { inviteQrFileId: uploaded.fileID, updatedAt: db.serverDate() } });
  return { fileID: uploaded.fileID };
}

async function listMyDirectReferrals(params) {
  const user = await getCurrentUser();
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_PAGE_SIZE);
  const includeInactive = params.includeInactive === true;
  const collection = db.collection(USERS).where({ referrerUserId: user._id });
  const allResult = await collection.orderBy("referralBoundAt", "desc").get();
  const directUsers = includeInactive ? allResult.data : allResult.data.filter((item) => item.participantStatus !== "INACTIVE");
  const listResult = { data: directUsers.slice((page - 1) * pageSize, page * pageSize) };
  return {
    list: listResult.data.map((item) => ({
      _id: item._id,
      nickname: item.nickname || "微信用户",
      avatarUrl: item.avatarUrl || "",
      participantStatus: item.participantStatus === "INACTIVE" ? "INACTIVE" : "ACTIVE",
      boundAt: item.referralBoundAt
    })),
    page,
    pageSize,
    total: directUsers.length,
    hasMore: page * pageSize < directUsers.length
  };
}

exports.main = async (event = {}) => {
  try {
    const params = getParams(event);
    let data;
    switch (params.action) {
      case "acceptInvite": data = await acceptInvite(params); break;
      case "getMyReferralInfo": data = await getMyReferralInfo(); break;
      case "getMyInviteQrCode": data = await getMyInviteQrCode(); break;
      case "listMyDirectReferrals": data = await listMyDirectReferrals(params); break;
      default: return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    console.error("referralApi failed", error && error.message);
    return failure("INTERNAL_ERROR", "推荐服务暂不可用，请稍后重试");
  }
};
