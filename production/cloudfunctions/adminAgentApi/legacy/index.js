const { legacyWhere } = require("./legacy-commerce-scope");
const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");
const { AGENT_LEVEL, getQualificationRules, getPeriodKey, recordPerformanceIfNeeded } = require("./_shared/performance");
const { LEVEL_RANK } = require("./_shared/agent-level");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const command = db.command;
const USERS = "users";
const ORDERS = "orders";
const PROFILES = "agentProfiles";
const QUARTERLY = "quarterlyPerformance";
const LEVEL_RECORDS = "agentLevelRecords";
const PERFORMANCE = "performanceRecords";
const AUDIT_LOGS = "adminAuditLogs";
const MAX_PAGE_SIZE = 100;

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }
function business(code, message) { const error = new Error(message); error.isBusinessError = true; error.code = code; return error; }
function params(event) { return event.data && typeof event.data === "object" ? Object.assign({}, event, event.data) : event; }
function page(value, fallback) { const number = Number(value); return Number.isInteger(number) && number > 0 ? number : fallback; }
function text(value) { return String(value || "").trim(); }
function maskPhone(value) { const phone = String(value || ""); return phone.length >= 7 ? phone.slice(0, 3) + "****" + phone.slice(-4) : ""; }
function levelProfile(userId, periodKey) { return { userId, identityLevel: AGENT_LEVEL.MEMBER, settlementLevel: AGENT_LEVEL.MEMBER, currentPeriodKey: periodKey, cumulativePersonalPerformanceFen: 0, cumulativeDownlinePerformanceFen: 0, cumulativeDirectValidOrderCount: 0, cumulativeUpgradeDirectValidOrderCount: 0, cumulativeUpgradeQualifiedDirectMemberCount: 0, directCityAgentCount: 0 }; }

async function assertAdmin(context) { const result = await adminIdentity.isAdmin(db, context); if (!result.isAdmin) throw business("ADMIN_FORBIDDEN", "无管理员权限"); return result.identity; }
async function findOne(collection, query) { const result = await collection.where(query).limit(1).get(); return result.data[0] || null; }
async function findUser(userId) { const user = await findOne(db.collection(USERS), { _id: userId }); if (!user) throw business("USER_NOT_FOUND", "用户不存在"); return user; }
function agentRow(user, profile, quarterly) { const item = Object.assign(levelProfile(user._id, getPeriodKey(new Date())), profile || {}); return { _id: user._id, nickname: user.nickname || "微信用户", avatarUrl: user.avatarUrl || "", maskedPhone: maskPhone(user.phone), identityLevel: item.identityLevel, identityLevelSince: item.identityLevelSince || null, levelSource: item.levelSource || "AUTO", autoQualifiedCity: item.autoQualifiedCity === true || (item.autoQualifiedCity !== false && item.levelSource !== "MANUAL_ADMIN" && LEVEL_RANK[item.identityLevel] >= LEVEL_RANK.CITY), settlementLevel: item.settlementLevel, cumulativePersonalPerformanceFen: Number(item.cumulativePersonalPerformanceFen || 0), cumulativeDownlinePerformanceFen: Number(item.cumulativeDownlinePerformanceFen || 0), cumulativeTeamPerformanceFen: Number(item.cumulativePersonalPerformanceFen || 0) + Number(item.cumulativeDownlinePerformanceFen || 0), currentQuarterTeamPerformanceFen: quarterly ? quarterly.teamPerformanceFen : 0, currentQuarterDownlinePerformanceFen: quarterly ? Number(quarterly.downlinePerformanceFen || 0) : 0, qualifiedDirectMemberCount: item.cumulativeUpgradeQualifiedDirectMemberCount || 0, directValidOrderCount: item.cumulativeUpgradeDirectValidOrderCount || item.cumulativeDirectValidOrderCount || 0, directCityAgentCount: item.directCityAgentCount || 0 }; }

async function listAgents(input, context) {
  await assertAdmin(context);
  const currentPeriodKey = getPeriodKey(new Date());
  const keyword = text(input.keyword); const requestedLevel = text(input.level);
  const query = keyword ? command.or({ nickname: new db.RegExp({ regexp: keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), options: "i" }) }, { phone: new db.RegExp({ regexp: keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), options: "i" }) }) : {};
  const currentPage = page(input.page, 1); const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const collection = db.collection(USERS).where(query);
  const [countResult, usersResult] = await Promise.all([collection.count(), collection.orderBy("createdAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()]);
  const userIds = usersResult.data.map((user) => user._id);
  const [profilesResult, quarterlyResult] = userIds.length ? await Promise.all([
    db.collection(PROFILES).where({ userId: command.in(userIds) }).limit(MAX_PAGE_SIZE).get(),
    db.collection(QUARTERLY).where({ userId: command.in(userIds), periodKey: currentPeriodKey }).limit(MAX_PAGE_SIZE).get()
  ]) : [{ data: [] }, { data: [] }];
  const profileMap = profilesResult.data.reduce((map, item) => { map[item.userId] = item; return map; }, {});
  const quarterlyMap = quarterlyResult.data.reduce((map, item) => { map[item.userId] = item; return map; }, {});
  const list = [];
  for (const user of usersResult.data) {
    const profile = profileMap[user._id];
    const quarterly = quarterlyMap[user._id];
    const row = agentRow(user, profile, quarterly);
    if (!requestedLevel || row.identityLevel === requestedLevel) list.push(row);
  }
  return { list, page: currentPage, pageSize, total: requestedLevel ? list.length : countResult.total, hasMore: currentPage * pageSize < countResult.total, periodKey: currentPeriodKey };
}

async function getAgentDetail(input, context) {
  await assertAdmin(context);
  const user = await findUser(text(input.userId));
  const periodKey = getPeriodKey(new Date());
  const [profile, quarterly, rules] = await Promise.all([findOne(db.collection(PROFILES), { userId: user._id }), findOne(db.collection(QUARTERLY), { userId: user._id, periodKey }), getQualificationRules(db)]);
  return { user: agentRow(user, profile, quarterly), quarterly: quarterly || { userId: user._id, periodKey, personalPerformanceFen: 0, downlinePerformanceFen: 0, teamPerformanceFen: 0, directValidOrderCount: 0, settlementLevel: AGENT_LEVEL.MEMBER }, rules };
}

async function getLevelHistory(input, context) {
  await assertAdmin(context); const userId = text(input.userId); await findUser(userId);
  const currentPage = page(input.page, 1); const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE); const collection = db.collection(LEVEL_RECORDS).where({ userId });
  const [countResult, result] = await Promise.all([collection.count(), collection.orderBy("effectiveAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()]);
  return { list: result.data, page: currentPage, pageSize, total: countResult.total };
}

async function getPerformanceDetail(input, context) {
  await assertAdmin(context); const userId = text(input.userId); await findUser(userId);
  const currentPage = page(input.page, 1); const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const query = command.or({ buyerUserId: userId }, { ancestorUserIds: userId }); const collection = db.collection(PERFORMANCE).where(query);
  const [countResult, result] = await Promise.all([collection.count(), collection.orderBy("completedAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()]);
  return { list: result.data.map((item) => Object.assign({}, item, { levelDepth: item.buyerUserId === userId ? 0 : Math.max(0, (item.ancestorUserIds || []).indexOf(userId) + 1) })), page: currentPage, pageSize, total: countResult.total };
}

async function grantAgentLevel(input, context) {
  const identity = await assertAdmin(context);
  const userId = text(input.userId);
  const toLevel = text(input.toLevel).toUpperCase();
  const reason = text(input.reason);
  if (!userId || !Object.prototype.hasOwnProperty.call(LEVEL_RANK, toLevel) || !reason || reason.length > 300) {
    throw business("INVALID_REQUEST", "请选择目标等级并填写不超过300字的授予原因");
  }
  const result = await db.runTransaction(async (transaction) => {
    const user = await findOne(transaction.collection(USERS), { _id: userId });
    if (!user) throw business("USER_NOT_FOUND", "用户不存在");
    if (user.participantStatus === "INACTIVE") throw business("PARTICIPANT_INACTIVE", "已退出成员不能获得新等级权益");
    if (identity.uid && (identity.uid === userId || identity.uid === user.uid)
      || identity.openId && identity.openId === user.openid) throw business("SELF_GRANT_FORBIDDEN", "不能为自己授予代理等级");
    let profile = await findOne(transaction.collection(PROFILES), { userId });
    const fromLevel = profile && profile.identityLevel || user.identityLevel || AGENT_LEVEL.MEMBER;
    if (toLevel === fromLevel) return { alreadyAtLevel: true, identityLevel: fromLevel };
    if (LEVEL_RANK[toLevel] <= LEVEL_RANK[fromLevel]) throw business("LEVEL_DOWNGRADE_FORBIDDEN", "代理身份仅允许升级");
    if (!profile) {
      const initial = Object.assign(levelProfile(userId, getPeriodKey(new Date())), { identityLevel: fromLevel, createdAt: db.serverDate() });
      const added = await transaction.collection(PROFILES).add({ data: initial });
      profile = Object.assign({ _id: added._id }, initial);
    }
    const autoQualifiedCity = profile.autoQualifiedCity === true
      || (profile.autoQualifiedCity !== false && profile.levelSource !== "MANUAL_ADMIN" && LEVEL_RANK[fromLevel] >= LEVEL_RANK.CITY);
    const effectiveAt = db.serverDate();
    await transaction.collection(PROFILES).doc(profile._id).update({ data: {
      identityLevel: toLevel, identityLevelSince: effectiveAt, levelSource: "MANUAL_ADMIN",
      autoQualifiedCity, manualGrantedAt: effectiveAt, manualGrantedBy: identity.uid || identity.openId || "",
      manualGrantReason: reason, updatedAt: effectiveAt
    } });
    await transaction.collection(USERS).doc(userId).update({ data: {
      identityLevel: toLevel, identityLevelSince: effectiveAt, updatedAt: effectiveAt
    } });
    const record = await transaction.collection(LEVEL_RECORDS).add({ data: {
      userId, fromLevel, toLevel, source: "MANUAL_ADMIN", reasonType: "MANUAL_ADMIN",
      reason, adminUid: identity.uid || "", adminOpenId: identity.openId || "",
      effectiveAt, createdAt: effectiveAt
    } });
    await transaction.collection(AUDIT_LOGS).add({ data: {
      action: "AGENT_LEVEL_GRANTED", targetType: "USER", targetId: userId, targetUserId: userId,
      beforeLevel: fromLevel, afterLevel: toLevel, source: "MANUAL_ADMIN", reason,
      adminUid: identity.uid || "", adminOpenId: identity.openId || "", effectiveAt, createdAt: effectiveAt
    } });
    return { identityLevel: toLevel, levelRecordId: record._id, alreadyAtLevel: false };
  });
  return result && Object.prototype.hasOwnProperty.call(result, "result") ? result.result : result;
}

async function repairPerformanceForOrder(input, context) {
  await assertAdmin(context); const orderId = text(input.orderId); if (!orderId) throw business("INVALID_REQUEST", "订单参数无效");
  const order = await findOne(db.collection(ORDERS), legacyWhere(db, { _id: orderId })); if (!order) throw business("ORDER_NOT_FOUND", "订单不存在"); if (order.status !== "RECEIVED") throw business("ORDER_NOT_RECEIVED", "仅已完成订单可补建业绩");
  const result = await recordPerformanceIfNeeded({ db, order });
  console.log("[admin-agent-repair]", JSON.stringify({ orderId, result: result.alreadyExists ? "alreadyExists" : "recorded" }));
  return result;
}

exports.main = async (event = {}, context = {}) => {
  try {
    const input = params(event); let data;
    switch (input.action) {
      case "listAgents": data = await listAgents(input, context); break;
      case "getAgentDetail": data = await getAgentDetail(input, context); break;
      case "getPerformanceDetail": data = await getPerformanceDetail(input, context); break;
      case "getLevelHistory": data = await getLevelHistory(input, context); break;
      case "grantAgentLevel": data = await grantAgentLevel(input, context); break;
      case "repairPerformanceForOrder": data = await repairPerformanceForOrder(input, context); break;
      default: return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    console.error("adminAgentApi failed", error && error.message);
    return failure("INTERNAL_ERROR", "代理服务暂不可用，请稍后重试");
  }
};
