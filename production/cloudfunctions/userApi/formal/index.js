const { isTestRuntime } = require("./_shared/test-runtime");
const { isFormalOrderRuntime } = require("./_shared/v3-formal-order-runtime");
const cloud = require("wx-server-sdk");
const { resolveWechatOpenId, assertWechatUserIdentity } = require("./_shared/wechat-identity");
const { ensureV3Member } = require("./_shared/v3-member");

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
  const authorizedPhone = user.wechatAuthorizedPhone;
  return {
    _id: user._id,
    nickname: user.nickname || "",
    avatarUrl: user.avatarUrl || "",
    inviteCode: user.inviteCode || "",
    phone: user.phone || "",
    wechatPhoneMasked: typeof authorizedPhone === "string" && /^1\d{10}$/.test(authorizedPhone)
      ? authorizedPhone.slice(0, 3) + "****" + authorizedPhone.slice(-4) : "",
    wechatPhoneBindingAvailable: false,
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

function assertAccountDomain(user, formal) {
  if (formal && (user.isTestData === true || user.fundDomain === "TEST_SIMULATION")) {
    throw createBusinessError("V3_MEMBER_DOMAIN_MISMATCH", "测试会员资料不能用于正式商城");
  }
  return user;
}

async function ensureUserRecord(openid, formal) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const transactionResult = await db.runTransaction(async (transaction) => {
        const result = await transaction.collection(USERS).where({ openid }).limit(2).get();
        if (result.data.length > 1) {
          throw createBusinessError("USER_IDENTITY_AMBIGUOUS", "用户身份存在重复记录，请联系管理员核验");
        }
        const existing = result.data[0];
        if (existing) {
          assertAccountDomain(existing, formal);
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
    const phone = String(profile.phone || "").trim();
    if (phone && !/^1\d{10}$/.test(phone)) {
      throw createBusinessError("INVALID_PHONE", "请输入正确手机号");
    }
    updates.phone = phone;
  }
  if (!Object.keys(updates).length) {
    throw createBusinessError("INVALID_REQUEST", "没有可更新的资料");
  }
  return updates;
}

async function updateProfile(params, openid, formal) {
  const updates = normalizeProfile(params.profile);
  const user = await ensureUserRecord(openid, formal);
  updates.updatedAt = db.serverDate();
  await db.collection(USERS).doc(user._id).update({ data: updates });
  return { user: toPublicUser(Object.assign({}, user, updates)) };
}

async function ensureCurrentV3Member(openid, formal) {
  const result = await db.collection(USERS).where({ openid }).limit(2).get();
  if (result.data.length > 1) throw createBusinessError("USER_IDENTITY_AMBIGUOUS", "用户身份存在重复记录，暂不能初始化V3会员");
  const user = assertWechatUserIdentity(result.data[0], openid, createBusinessError);
  assertAccountDomain(user, formal);
  const member = await ensureV3Member({ db, userId: user._id, formal });
  return { member: member.member, created: member.created };
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = isFormalOrderRuntime(process.env, context);
  if (!test && !formal) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用会员服务");
  try {
    const params = getParams(event);
    const openid = getOpenid();
    let data;
    switch (params.action) {
      case "ensureUser":
      case "getProfile":
        data = { user: toPublicUser(await ensureUserRecord(openid, formal)) };
        break;
      case "ensureV3Member":
        data = await ensureCurrentV3Member(openid, formal);
        break;
      case "updateProfile":
        data = await updateProfile(params, openid, formal);
        break;
      case "bindWechatPhone":
        return failure("PHONE_BINDING_NOT_ENABLED", "微信号码绑定暂未开放");
      default:
        return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) {
      return failure(error.code, error.code === "V3_MEMBER_INCONSISTENT" ? "V3会员身份记录不一致，请联系管理员" : error.message);
    }
    console.error("userApi failed", error);
    return failure("INTERNAL_ERROR", "用户服务暂不可用，请稍后重试");
  }
};
