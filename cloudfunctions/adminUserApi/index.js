const { isTestRuntime } = require("./_shared/test-runtime");
const { inFormalEnvironment, isFormalOrder } = require("./_shared/v3-formal-order-runtime");
const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const command = db.command;
const USERS = "users";
const ORDERS = "orders";
const ADDRESSES = "addresses";
const REFERRAL_CANDIDATES = "referralCandidates";
const REFERRAL_RELATIONS = "referralRelations";
const MAX_PAGE_SIZE = 100;
const OPENID_BATCH_SIZE = 50;
const QUERY_PAGE_SIZE = 100;

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }
function createBusinessError(code, message) { const error = new Error(message); error.isBusinessError = true; error.code = code; return error; }
function getParams(event) { return event.data && typeof event.data === "object" ? Object.assign({}, event, event.data) : event; }

async function assertAdmin(context) {
  const result = await adminIdentity.isAdmin(db, context);
  if (!result.isAdmin) throw createBusinessError("ADMIN_FORBIDDEN", "无管理员权限");
  return result.identity;
}

function normalizePage(value, fallback) {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : fallback;
}

function normalizeUserId(value) {
  const userId = String(value || "").trim();
  if (!userId) throw createBusinessError("INVALID_REQUEST", "用户参数无效");
  return userId;
}

function normalizeOptionalUserId(value) {
  return String(value || "").trim();
}

function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function maskPhone(phone) { const value = String(phone || ""); return value.length >= 7 ? value.slice(0, 3) + "****" + value.slice(-4) : ""; }
function maskFormalPhone(phone) { return /^\d{11}$/.test(String(phone || "")) ? maskPhone(phone) : ""; }
function maskIdentity(value) { const text = String(value || ""); return text.length > 10 ? text.slice(0, 5) + "******" + text.slice(-4) : ""; }
function getTime(value) { const date = value instanceof Date ? value : new Date(value); const time = date.getTime(); return Number.isNaN(time) ? 0 : time; }
function chunk(values, size) { const chunks = []; for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size)); return chunks; }

async function findUser(userId) {
  const result = await db.collection(USERS).where({ _id: userId }).limit(1).get();
  const user = result.data[0];
  if (!user) throw createBusinessError("USER_NOT_FOUND", "用户不存在");
  return user;
}

function toReferralUser(user) {
  return user ? {
    userId: user._id,
    nickname: user.nickname || "微信用户",
    avatarUrl: user.avatarUrl || ""
  } : null;
}

async function getReferralInfo(user) {
  const directCountRequest = db.collection(REFERRAL_RELATIONS).where({ referrerUserId: user._id }).count();
  const candidateRequest = user.referrerUserId
    ? Promise.resolve({ data: [] })
    : db.collection(REFERRAL_CANDIDATES).where({ userId: user._id }).limit(1).get();
  const referrerRequest = user.referrerUserId
    ? findUser(user.referrerUserId).catch(() => null)
    : Promise.resolve(null);
  const [directCountResult, candidateResult, referrer] = await Promise.all([
    directCountRequest,
    candidateRequest,
    referrerRequest
  ]);
  const candidate = candidateResult.data[0];
  const candidateReferrer = candidate && getTime(candidate.expiresAt) > Date.now()
    ? await findUser(candidate.referrerUserId).catch(() => null)
    : null;

  return {
    inviteCode: user.inviteCode || "",
    referrer: referrer ? Object.assign({ boundAt: user.referralBoundAt }, toReferralUser(referrer)) : null,
    candidate: candidateReferrer ? Object.assign({ expiresAt: candidate.expiresAt }, toReferralUser(candidateReferrer)) : null,
    directCount: directCountResult.total
  };
}

async function fetchByOpenids(collectionName, openids, orderBy) {
  const ids = [...new Set((openids || []).filter(Boolean))];
  const documents = [];
  for (const idsChunk of chunk(ids, OPENID_BATCH_SIZE)) {
    let offset = 0;
    while (true) {
      let request = db.collection(collectionName).where({ openid: command.in(idsChunk) });
      if (orderBy) request = request.orderBy(orderBy.field, orderBy.direction);
      const result = await request.skip(offset).limit(QUERY_PAGE_SIZE).get();
      documents.push.apply(documents, result.data);
      if (result.data.length < QUERY_PAGE_SIZE) break;
      offset += result.data.length;
    }
  }
  return documents;
}

function summarizeOrders(orders) {
  const summary = { total: 0, pendingPayment: 0, paid: 0, shipped: 0, received: 0, closed: 0, lastOrderAt: null };
  (orders || []).forEach((order) => {
    summary.total += 1;
    if (order.status === "PENDING_PAYMENT") summary.pendingPayment += 1;
    if (order.status === "PAID") summary.paid += 1;
    if (order.status === "SHIPPED") summary.shipped += 1;
    if (order.status === "RECEIVED") summary.received += 1;
    if (order.status === "CLOSED") summary.closed += 1;
    if (!summary.lastOrderAt || getTime(order.createdAt) > getTime(summary.lastOrderAt)) summary.lastOrderAt = order.createdAt;
  });
  return summary;
}

function logAdminAction(identity, action, targetId) {
  const operatorType = identity.uid ? "uid" : "openid";
  console.log("[admin-user-action]", JSON.stringify({ action, operatorType, targetId: maskIdentity(targetId), timestamp: new Date().toISOString() }));
}

function visibleOrders(orders, formal) {
  if (!formal) return orders;
  return orders.filter((order) => isFormalOrder(order) || (order.economicDomain !== "V3" && order.isTestData !== true
    && !["FORMAL", "TEST_SIMULATION"].includes(order.fundDomain)));
}

async function listUsers(params, context, formal) {
  await assertAdmin(context);
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_PAGE_SIZE);
  const keyword = String(params.keyword || "").trim();
  const referrerUserId = normalizeOptionalUserId(params.referrerUserId);
  if (keyword.length > 100) throw createBusinessError("INVALID_REQUEST", "搜索关键词过长");
  let query = {};
  if (referrerUserId) {
    query = { referrerUserId };
  } else if (keyword) {
    const expression = new db.RegExp({ regexp: escapeRegExp(keyword), options: "i" });
    query = command.or({ nickname: expression }, { phone: expression });
  }
  const collection = db.collection(USERS).where(query);
  const [countResult, userResult] = await Promise.all([
    collection.count(),
    collection.orderBy("createdAt", "desc").skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const users = userResult.data;
  const openids = users.map((user) => user.openid).filter(Boolean);
  const [orders, addresses] = await Promise.all([
    fetchByOpenids(ORDERS, openids),
    formal ? [] : fetchByOpenids(ADDRESSES, openids)
  ]);
  const ordersByOpenid = {};
  const addressCountByOpenid = {};
  visibleOrders(orders, formal).forEach((order) => { (ordersByOpenid[order.openid] || (ordersByOpenid[order.openid] = [])).push(order); });
  addresses.forEach((address) => { addressCountByOpenid[address.openid] = (addressCountByOpenid[address.openid] || 0) + 1; });
  const list = users.map((user) => {
    const orderSummary = summarizeOrders(ordersByOpenid[user.openid] || []);
    return {
      _id: user._id,
      nickname: user.nickname || "",
      avatarUrl: user.avatarUrl || "",
      maskedPhone: formal ? maskFormalPhone(user.phone) : maskPhone(user.phone),
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      addressCount: addressCountByOpenid[user.openid] || 0,
      orderCount: orderSummary.total,
      lastOrderAt: orderSummary.lastOrderAt,
      adminRemark: user.adminRemark || ""
    };
  });
  return { list, page, pageSize, total: countResult.total, hasMore: page * pageSize < countResult.total, ...(formal ? { formalUsers: true } : {}) };
}

function toAddressItem(address) {
  return {
    _id: address._id,
    receiverName: address.receiverName || "",
    maskedPhone: maskPhone(address.phone),
    province: address.province || "",
    city: address.city || "",
    district: address.district || "",
    detailAddress: address.detailAddress || "",
    postalCode: address.postalCode || "",
    isDefault: address.isDefault === true
  };
}

function toRecentOrder(order) {
  return {
    _id: order._id,
    orderNo: order.orderNo,
    status: order.status,
    createdAt: order.createdAt,
    totalQuantity: order.totalQuantity,
    payAmountFen: order.payAmountFen,
    items: (order.items || []).map((item) => ({ name: item.name, quantity: item.quantity }))
  };
}

async function getUserDetail(params, context, formal) {
  await assertAdmin(context);
  const user = await findUser(normalizeUserId(params.userId));
  const [rawOrders, addresses] = await Promise.all([
    fetchByOpenids(ORDERS, [user.openid], { field: "createdAt", direction: "desc" }),
    formal ? [] : fetchByOpenids(ADDRESSES, [user.openid])
  ]);
  const orders = visibleOrders(rawOrders, formal);
  orders.sort((left, right) => getTime(right.createdAt) - getTime(left.createdAt));
  addresses.sort((left, right) => Number(right.isDefault) - Number(left.isDefault));
  return {
    user: {
      _id: user._id,
      nickname: user.nickname || "",
      avatarUrl: user.avatarUrl || "",
      phone: formal ? maskFormalPhone(user.phone) : user.phone || "",
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      adminRemark: user.adminRemark || ""
    },
    orderSummary: summarizeOrders(orders),
    recentOrders: orders.slice(0, 5).map(toRecentOrder),
    addresses: addresses.map(toAddressItem),
    referral: await getReferralInfo(user),
    systemInfo: { maskedOpenid: maskIdentity(user.openid) },
    ...(formal ? { formalUsers: true } : {})
  };
}

async function updateAdminRemark(params, context) {
  const identity = await assertAdmin(context);
  const userId = normalizeUserId(params.userId);
  const remark = String(params.adminRemark || "").trim();
  if (remark.length > 500) throw createBusinessError("INVALID_REQUEST", "运营备注不能超过500个字符");
  await findUser(userId);
  await db.collection(USERS).doc(userId).update({ data: { adminRemark: remark, updatedAt: db.serverDate() } });
  logAdminAction(identity, "updateAdminRemark", userId);
  return { userId, adminRemark: remark };
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = process.env.V3_FORMAL_ADMIN_RELEASE === "enabled" && inFormalEnvironment(process.env, context);
  if (!test && !formal) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用用户管理服务");
  try {
    const params = getParams(event);
    let data;
    switch (params.action) {
      case "listUsers": data = await listUsers(params, context, formal); break;
      case "getUserDetail": data = await getUserDetail(params, context, formal); break;
      case "updateAdminRemark":
        if (formal) return failure("MEMBER_READ_ONLY", "正式用户管理仅提供查询");
        data = await updateAdminRemark(params, context); break;
      default: return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    console.error("adminUserApi failed", error && error.message);
    return failure("INTERNAL_ERROR", "用户管理服务暂不可用，请稍后重试");
  }
};
