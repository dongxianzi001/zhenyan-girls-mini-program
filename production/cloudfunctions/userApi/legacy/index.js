const cloud = require("wx-server-sdk");
const { resolveWechatOpenId, assertWechatUserIdentity } = require("./_shared/wechat-identity");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const USERS = "users";
const INVITE_CODE_LENGTH = 10;
const INVITE_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function success(data) {
  return { success: true, data };
}

function failure(code, message) {
  return { success: false, code, message };
}

function createBusinessError(code, message) {
  const error = new Error(message);
  error.isBusinessError = true;
  error.code = code;
  return error;
}

function getParams(event) {
  return event.data && typeof event.data === "object"
    ? Object.assign({}, event, event.data)
    : event;
}

function getOpenid() {
  return resolveWechatOpenId(cloud, createBusinessError);
}

function toPublicUser(user) {
  return {
    _id: user._id,
    nickname: user.nickname || "",
    avatarUrl: user.avatarUrl || "",
    phone: user.phone || "",
    status: user.status || "active",
    participantStatus: user.participantStatus === "INACTIVE" ? "INACTIVE" : "ACTIVE",
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLoginAt: user.lastLoginAt
  };
}

function createInviteCode() {
  let code = "";
  for (let index = 0; index < INVITE_CODE_LENGTH; index += 1) {
    code += INVITE_CODE_CHARS[Math.floor(Math.random() * INVITE_CODE_CHARS.length)];
  }
  return code;
}

async function generateUniqueInviteCode(collection) {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const inviteCode = createInviteCode();
    const result = await collection.where({ inviteCode }).limit(1).get();
    if (!result.data.length) {
      return inviteCode;
    }
  }
  throw createBusinessError("INTERNAL_ERROR", "邀请码生成失败，请稍后重试");
}

async function ensureUserRecord(openid) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const transactionResult = await db.runTransaction(async (transaction) => {
        const result = await transaction.collection(USERS).where({ openid }).limit(1).get();
        const existing = result.data[0];
        if (existing) {
          const inviteCode = existing.inviteCode || await generateUniqueInviteCode(transaction.collection(USERS));
          await transaction.collection(USERS).doc(existing._id).update({
            data: {
              ...(existing.inviteCode ? {} : { inviteCode }),
              lastLoginAt: db.serverDate(),
              updatedAt: db.serverDate()
            }
          });
          return Object.assign({}, existing, { inviteCode, lastLoginAt: new Date() });
        }

        const user = {
          openid,
          inviteCode: await generateUniqueInviteCode(transaction.collection(USERS)),
          nickname: "",
          avatarUrl: "",
          phone: "",
          status: "active",
          participantStatus: "ACTIVE",
          createdAt: db.serverDate(),
          updatedAt: db.serverDate(),
          lastLoginAt: db.serverDate()
        };
        const addResult = await transaction.collection(USERS).add({ data: user });
        return Object.assign({ _id: addResult._id }, user);
      });
      return assertWechatUserIdentity(transactionResult.result || transactionResult, openid, createBusinessError);
    } catch (error) {
      lastError = error;
      if (!/duplicate|inviteCode|unique/i.test(String(error && error.message || ""))) {
        throw error;
      }
    }
  }
  throw lastError || createBusinessError("INTERNAL_ERROR", "邀请码生成失败，请稍后重试");
}

function normalizeProfile(profile) {
  if (!profile || typeof profile !== "object") {
    throw createBusinessError("INVALID_REQUEST", "用户资料无效");
  }
  const updates = {};
  if (Object.prototype.hasOwnProperty.call(profile, "nickname")) {
    updates.nickname = String(profile.nickname || "").trim().slice(0, 50);
  }
  if (Object.prototype.hasOwnProperty.call(profile, "avatarUrl")) {
    updates.avatarUrl = String(profile.avatarUrl || "").trim().slice(0, 500);
  }
  if (Object.prototype.hasOwnProperty.call(profile, "phone")) {
    updates.phone = String(profile.phone || "").trim().slice(0, 30);
  }
  if (!Object.keys(updates).length) {
    throw createBusinessError("INVALID_REQUEST", "没有可更新的资料");
  }
  return updates;
}

async function updateProfile(params) {
  const openid = getOpenid();
  const user = await ensureUserRecord(openid);
  const updates = normalizeProfile(params.profile);
  updates.updatedAt = db.serverDate();
  await db.collection(USERS).doc(user._id).update({ data: updates });
  return { user: toPublicUser(Object.assign({}, user, updates)) };
}

exports.main = async (event = {}) => {
  try {
    const params = getParams(event);
    const openid = getOpenid();
    let data;
    switch (params.action) {
      case "ensureUser":
        data = { user: toPublicUser(await ensureUserRecord(openid)) };
        break;
      case "getProfile":
        data = { user: toPublicUser(await ensureUserRecord(openid)) };
        break;
      case "updateProfile":
        data = await updateProfile(params);
        break;
      default:
        return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) {
      return failure(error.code, error.message);
    }
    console.error("userApi failed", error);
    return failure("INTERNAL_ERROR", "用户服务暂不可用，请稍后重试");
  }
};
