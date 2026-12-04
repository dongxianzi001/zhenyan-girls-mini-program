const { isTestRuntime } = require("./_shared/test-runtime");
const { isFormalMonthlyRuntime, formalMonthlyFields, matchesFundDomain } = require("./_shared/v3-formal-monthly-runtime");
const { inFormalEnvironment } = require("./_shared/v3-formal-order-runtime");
const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");
const { AGENT_LEVEL, getQualificationRules, getPeriodKey, recordPerformanceIfNeeded } = require("./_shared/performance");
const { approveV3ManualGrant, monthStart } = require("./_shared/v3-manual-grant");
const { followingMonth } = require("./_shared/v3-receipt-month-fence");
const { runMonthlyPromotion } = require("./_shared/v3-monthly-promotion-coordinator");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const command = db.command;
const USERS = "users";
const ORDERS = "orders";
const PROFILES = "agentProfiles";
const QUARTERLY = "quarterlyPerformance";
const LEVEL_RECORDS = "agentLevelRecords";
const PERFORMANCE = "performanceRecords";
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
function agentRow(user, profile, quarterly) { const item = Object.assign(levelProfile(user._id, getPeriodKey(new Date())), profile || {}); return { _id: user._id, nickname: user.nickname || "微信用户", avatarUrl: user.avatarUrl || "", maskedPhone: maskPhone(user.phone), identityLevel: item.identityLevel, identityLevelSince: item.identityLevelSince || null, settlementLevel: item.settlementLevel, cumulativePersonalPerformanceFen: Number(item.cumulativePersonalPerformanceFen || 0), cumulativeDownlinePerformanceFen: Number(item.cumulativeDownlinePerformanceFen || 0), cumulativeTeamPerformanceFen: Number(item.cumulativePersonalPerformanceFen || 0) + Number(item.cumulativeDownlinePerformanceFen || 0), currentQuarterTeamPerformanceFen: quarterly ? quarterly.teamPerformanceFen : 0, currentQuarterDownlinePerformanceFen: quarterly ? Number(quarterly.downlinePerformanceFen || 0) : 0, qualifiedDirectMemberCount: item.cumulativeUpgradeQualifiedDirectMemberCount || 0, directValidOrderCount: item.cumulativeUpgradeDirectValidOrderCount || item.cumulativeDirectValidOrderCount || 0, directCityAgentCount: item.directCityAgentCount || 0 }; }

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

// V3 identity is independent of the historical agent profile. Reading this
// endpoint must never create a membership on behalf of an existing V2 user.
async function getV3AgentDetail(input, context, formal = false) {
  await assertAdmin(context);
  const user = await findUser(text(input.userId));
  const memberId = `V3_MEMBER:${user._id}`;
  const [member, identity] = await Promise.all([
    findOne(db.collection("v3EconomicMembers"), { _id: memberId }),
    findOne(db.collection("v3InitialMemberIdentities"), { _id: `INITIAL_MEMBER:${user._id}` })
  ]);
  if (!member && !identity) return { enrolled: false };
  if (!member || member.domain !== "V3" || member.userId !== user._id
    || (formal && (!matchesFundDomain(member, true) || !matchesFundDomain(identity, true)))
    || !["MEMBER", "DISTRICT", "CITY", "PROVINCE"].includes(member.identityLevel)
    || !Number.isSafeInteger(member.lifetimePerformanceFen) || member.lifetimePerformanceFen < 0
    || !identity || identity.domain !== "V3" || identity.userId !== user._id || identity.memberId !== memberId
    || identity.type !== "INITIAL_MEMBER" || identity.level !== "MEMBER" || !identity.createdAt || !identity.effectiveAt) {
    throw business("V3_MEMBER_INCONSISTENT", "V3会员资料异常，请核查身份记录");
  }
  const directScope = { domain: "V3", referrerMemberId: memberId, ...formalMonthlyFields(formal) };
  const [relations, qualifications] = await Promise.all([
    db.collection("v3ReferralRelations").where(directScope).count(),
    db.collection("v3DirectRecruitQualifications").where(directScope).count()
  ]);
  return { enrolled: true, identityLevel: member.identityLevel, identityLevelSince: member.identityLevelSince || null,
    lifetimePerformanceFen: member.lifetimePerformanceFen, directCount: relations.total,
    processedQualifiedDirectCount: qualifications.total, ...(formal ? { nickname: user.nickname || "微信用户" } : {}) };
}

async function getV3ReferralInfo(input, context, formal = false) {
  const summary = await getV3AgentDetail(input, context, formal);
  if (!summary.enrolled) return { enrolled: false };
  const userId = text(input.userId);
  const memberId = `V3_MEMBER:${userId}`;
  const [member, relation] = await Promise.all([
    findOne(db.collection("v3EconomicMembers"), { _id: memberId }),
    findOne(db.collection("v3ReferralRelations"), { _id: `V3_RELATION:${memberId}` })
  ]);
  if (!member || member.domain !== "V3" || member.userId !== userId || (formal && !matchesFundDomain(member, true))
    || Boolean(member.referrerMemberId) !== Boolean(relation)
    || (relation && (relation.domain !== "V3" || relation.memberId !== memberId || (formal && !matchesFundDomain(relation, true))
      || relation.referrerMemberId !== member.referrerMemberId || relation.referrerMemberId === memberId))) {
    throw business("V3_REFERRAL_INCONSISTENT", "V3推荐关系数据异常，请核对");
  }
  let candidate = null;
  let canAcceptInvite = false;
  if (!relation) {
    const [user, received, candidateRecord] = await Promise.all([
      findUser(userId),
      findOne(db.collection(ORDERS), { economicDomain: "V3", buyerMemberId: memberId, status: "RECEIVED", ...formalMonthlyFields(formal) }),
      findOne(db.collection("v3ReferralCandidates"), { _id: `V3_CANDIDATE:${memberId}` })
    ]);
    if (candidateRecord && (candidateRecord.domain !== "V3" || candidateRecord.memberId !== memberId
      || (formal && !matchesFundDomain(candidateRecord, true))
      || typeof candidateRecord.referrerMemberId !== "string" || !candidateRecord.referrerMemberId)) {
      throw business("V3_REFERRAL_INCONSISTENT", "V3候选推荐关系异常，请核对");
    }
    canAcceptInvite = user.status === "active" && !received;
    if (canAcceptInvite) candidate = candidateRecord;
  }
  const parentId = relation ? relation.referrerMemberId : candidate && candidate.referrerMemberId;
  if (!parentId) return { enrolled: true, referrer: null, candidate: null, canAcceptInvite, directCount: summary.directCount };
  if (typeof parentId !== "string" || parentId === memberId) throw business("V3_REFERRAL_INCONSISTENT", "V3推荐人身份异常，请核对");
  const parent = await findOne(db.collection("v3EconomicMembers"), { _id: parentId });
  if (!parent || parent.domain !== "V3" || typeof parent.userId !== "string" || parent._id !== `V3_MEMBER:${parent.userId}`
    || (formal && !matchesFundDomain(parent, true))) {
    throw business("V3_REFERRAL_INCONSISTENT", "V3推荐人身份异常，请核对");
  }
  const parentIdentity = await findOne(db.collection("v3InitialMemberIdentities"), { _id: `INITIAL_MEMBER:${parent.userId}` });
  if (!parentIdentity || parentIdentity.domain !== "V3" || parentIdentity.userId !== parent.userId
    || (formal && !matchesFundDomain(parentIdentity, true))
    || parentIdentity.memberId !== parent._id || parentIdentity.type !== "INITIAL_MEMBER" || parentIdentity.level !== "MEMBER"
    || !parentIdentity.createdAt || !parentIdentity.effectiveAt) {
    throw business("V3_REFERRAL_INCONSISTENT", "V3推荐人身份异常，请核对");
  }
  const parentUser = await findUser(parent.userId);
  const parentView = { userId: parentUser._id, nickname: parentUser.nickname || "微信用户" };
  return { enrolled: true, directCount: summary.directCount, canAcceptInvite,
    referrer: relation ? Object.assign({ boundAt: relation.boundAt || null }, parentView) : null,
    candidate: candidate ? parentView : null };
}

async function getV3ReferralWithReceipt(input, context, formal) {
  await assertAdmin(context);
  const userId = text(input.userId);
  const memberId = `V3_MEMBER:${userId}`;
  const fund = formalMonthlyFields(formal);
  const orderScope = formal ? fund : { fundDomain: command.nin(["FORMAL"]), isTestData: command.nin([false]) };
  const scope = { economicDomain: "V3", buyerMemberId: memberId, status: "RECEIVED", ...orderScope };
  const [orders, relation, candidate] = await Promise.all([
    db.collection(ORDERS).where(scope).orderBy("receivedAt", "asc").orderBy("_id", "asc").limit(1).get(),
    findOne(db.collection("v3ReferralRelations"), { _id: `V3_RELATION:${memberId}` }),
    findOne(db.collection("v3ReferralCandidates"), { _id: `V3_CANDIDATE:${memberId}` })
  ]);
  const order = orders.data[0];
  let info;
  let reason = "";
  try {
    info = await getV3ReferralInfo(input, context, formal);
  } catch (error) {
    if (["V3_REFERRAL_INCONSISTENT", "V3_MEMBER_INCONSISTENT"].includes(error.code)) {
      info = { enrolled: true, referrer: null, candidate: null, directCount: null };
      reason = error.code;
    } else if (error.code === "USER_NOT_FOUND") {
      await findUser(userId);
      info = { enrolled: true, referrer: null, candidate: null, directCount: null };
      reason = "REFERRER_USER_MISSING";
    } else {
      throw error;
    }
  }
  const receivedAt = order?.receivedAt instanceof Date && Number.isFinite(order.receivedAt.getTime()) ? order.receivedAt : null;
  const firstReceipt = order && order.buyerUserId === userId && matchesFundDomain(order, formal)
    ? { orderId: order._id, orderNo: order.orderNo || order._id, receivedAt } : null;
  if (order) {
    const event = firstReceipt && await findOne(db.collection("v3EconomicEvents"), { _id: `ORDER_RECEIVED:${order._id}` });
    const verified = firstReceipt && receivedAt && matchesFundDomain(event, formal) && event.domain === "V3"
      && event.type === "ORDER_RECEIVED" && event.orderId === order._id && event.buyerUserId === userId
      && event.buyerMemberId === memberId && event.receivedAt?.getTime?.() === receivedAt.getTime() && Array.isArray(event.ancestorMemberIds);
    if (!reason) {
      if (!info.enrolled) reason = "RECEIPT_WITHOUT_IDENTITY";
      else if (!verified) reason = "RECEIPT_EVIDENCE_INVALID";
      else if (info.referrer && (event.ancestorMemberIds[0] !== `V3_MEMBER:${info.referrer.userId}`
        || relation?.sourceOrderId !== order._id)) reason = "BINDING_SOURCE_MISMATCH";
      else if (!info.referrer && (candidate || event.ancestorMemberIds.length)) reason = "RECEIPT_UNBOUND_REVIEW";
      else if (!info.referrer) reason = "NO_REFERRER_AT_RECEIPT";
    }
  } else if (!reason && info.referrer) reason = "BINDING_WITHOUT_RECEIPT";
  else if (!reason && info.enrolled && !info.canAcceptInvite) reason = "ACCOUNT_INACTIVE";
  const review = reason && !["NO_REFERRER_AT_RECEIPT", "ACCOUNT_INACTIVE"].includes(reason);
  const bindingStatus = review ? "REVIEW" : info.referrer ? "BOUND" : info.candidate ? "PENDING" : info.enrolled ? "UNBOUND" : "NOT_ENROLLED";
  return { ...info, receiptChecked: true, hasReceivedOrder: Boolean(order), firstReceipt, bindingStatus, reason };
}

async function listV3DirectMembers(input, context, formal = false) {
  const summary = await getV3AgentDetail(input, context, formal);
  if (!summary.enrolled) return { list: [], total: 0, page: 1, pageSize: 20, hasMore: false };
  const memberId = `V3_MEMBER:${text(input.userId)}`;
  const currentPage = page(input.page, 1);
  if (currentPage > 1000) throw business("INVALID_REQUEST", "页码超出范围");
  const pageSize = Math.min(page(input.pageSize, 20), 20);
  const query = db.collection("v3ReferralRelations").where({ domain: "V3", referrerMemberId: memberId, ...formalMonthlyFields(formal) });
  const [count, records] = await Promise.all([query.count(), query.orderBy("_id", "asc").skip((currentPage - 1) * pageSize).limit(pageSize).get()]);
  const list = await Promise.all(records.data.map(async (relation) => {
    if (!relation || typeof relation.memberId !== "string" || relation._id !== `V3_RELATION:${relation.memberId}` || relation.memberId === memberId
      || (formal && !matchesFundDomain(relation, true))) {
      throw business("V3_REFERRAL_INCONSISTENT", "V3直属关系数据异常，请核对");
    }
    const child = await findOne(db.collection("v3EconomicMembers"), { _id: relation.memberId });
    if (!child || child.domain !== "V3" || child.referrerMemberId !== memberId || typeof child.userId !== "string"
      || (formal && !matchesFundDomain(child, true))
      || child._id !== `V3_MEMBER:${child.userId}` || !["MEMBER", "DISTRICT", "CITY", "PROVINCE"].includes(child.identityLevel)) {
      throw business("V3_REFERRAL_INCONSISTENT", "V3直属会员身份异常，请核对");
    }
    const [identity, childUser] = await Promise.all([
      findOne(db.collection("v3InitialMemberIdentities"), { _id: `INITIAL_MEMBER:${child.userId}` }),
      findOne(db.collection(USERS), { _id: child.userId })
    ]);
    if (!identity || identity.domain !== "V3" || identity.userId !== child.userId || identity.memberId !== child._id
      || (formal && !matchesFundDomain(identity, true))
      || identity.type !== "INITIAL_MEMBER" || identity.level !== "MEMBER" || !identity.createdAt || !identity.effectiveAt) {
      throw business("V3_REFERRAL_INCONSISTENT", "V3直属会员身份异常，请核对");
    }
    if (!childUser && child.isTestData !== true) throw business("V3_REFERRAL_INCONSISTENT", "V3直属会员资料异常，请核对");
    return { userId: child.userId, nickname: childUser ? childUser.nickname || "微信用户" : "隔离测试会员",
      syntheticTestMember: !childUser, identityLevel: child.identityLevel, boundAt: relation.boundAt || null };
  }));
  return { list, total: count.total, page: currentPage, pageSize, hasMore: currentPage * pageSize < count.total };
}

async function approveManualV3Grade(input, context, formal = false) {
  const identity = await assertAdmin(context);
  const operatorId = identity.uid || identity.openId;
  if (!operatorId) throw business("ADMIN_FORBIDDEN", "无法确认管理员身份");
  const control = await findOne(db.collection("v3MonthlyPromotionControl"), { _id: "V3_PROMOTION_CONTROL" });
  if (!matchesFundDomain(control, formal) || control.domain !== "V3" || control.receiptWritersFenced !== true
    || control.approvalWritersFenced !== true || control.previousInstancesDrained !== true) {
    throw business("V3_MONTH_CONTROL_NOT_READY", "月度晋级处理尚未就绪，暂不能审批授级");
  }
  try {
    return await approveV3ManualGrant({ db, userId: text(input.userId), targetLevel: text(input.targetLevel),
      effectiveMonth: text(input.effectiveMonth), operatorId, runtimeContext: context, formal });
  } catch (error) {
    const messages = {
      V3_GRANT_INVALID: "授级参数无效", V3_GRANT_LEVEL_INVALID: "请选择有效代理等级",
      V3_GRANT_MONTH_INVALID: "请选择有效生效月份", V3_GRANT_MUST_BE_APPROVED_IN_ADVANCE: "须在生效月之前完成审批",
      V3_GRANT_MEMBER_INVALID: "会员的 V3 身份无效", V3_GRANT_NOT_AN_UPGRADE: "人工授级只能升不能降",
      V3_GRANT_MONTH_CLOSED: "该月份的授级审批已关闭", V3_GRANT_CONFLICT: "该会员本月已有不同的授级审批"
    };
    if (messages[error.code]) throw business(error.code, messages[error.code]);
    throw error;
  }
}

// Manual recovery path: the server chooses the next due month and the
// coordinator enforces the same fencing and ordering as the scheduled worker.
async function processV3MonthlyPromotion(context, formal = false) {
  await assertAdmin(context);
  const control = await findOne(db.collection("v3MonthlyPromotionControl"), { _id: "V3_PROMOTION_CONTROL" });
  if (!matchesFundDomain(control, formal) || control.domain !== "V3" || typeof control.firstMonth !== "string") {
    throw business("V3_MONTH_CONTROL_NOT_READY", "月度晋级控制尚未就绪，不能执行");
  }
  try {
    monthStart(control.firstMonth);
    const month = control.lastCompletedMonth == null ? control.firstMonth : followingMonth(control.lastCompletedMonth);
    if (control.activeMonth && control.activeMonth !== month) throw business("V3_MONTH_PREDECESSOR_INCOMPLETE", "上月晋级尚未完成");
    const now = new Date();
    if (now < monthStart(month)) return { processed: false, reason: "NOT_DUE", month };
    const result = await runMonthlyPromotion({ db, effectiveMonth: month, now, runtimeContext: context, maxItems: 10, formal });
    return Object.assign({ month }, result);
  } catch (error) {
    if (error.isBusinessError) throw error;
    const code = String(error && error.code || "");
    if (/^V3_[A-Z0-9_]{1,76}$/.test(code)) throw business(code, "月度晋级未完成，请核对控制及处理状态");
    throw error;
  }
}

async function listManualV3Grades(input, context, formal = false) {
  await assertAdmin(context);
  const user = await findUser(text(input.userId));
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 10), MAX_PAGE_SIZE);
  if (currentPage > 1000) throw business("INVALID_REQUEST", "页码超出范围");
  const query = db.collection("v3ManualGradeGrants").where({ domain: "V3", memberId: `V3_MEMBER:${user._id}`, ...formalMonthlyFields(formal) });
  const [count, result] = await Promise.all([query.count(), query.orderBy("effectiveMonth", "desc").orderBy("_id", "desc")
    .skip((currentPage - 1) * pageSize).limit(pageSize).get()]);
  return { list: result.data.map((grant) => ({ _id: grant._id, targetLevel: grant.targetLevel,
    fromLevelAtApproval: grant.fromLevelAtApproval, effectiveMonth: grant.effectiveMonth, effectiveAt: grant.effectiveAt,
    approvedAt: grant.approvedAt, approvedBy: formal ? undefined : grant.approvedBy, status: grant.status, processedAt: grant.processedAt || null })),
    page: currentPage, pageSize, total: count.total, hasMore: currentPage * pageSize < count.total };
}

async function listV3Agents(input, context, formal = false) {
  await assertAdmin(context);
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const level = text(input.level);
  if (level && !["MEMBER", "DISTRICT", "CITY", "PROVINCE"].includes(level)) throw business("INVALID_LEVEL", "身份等级无效");
  const filter = { domain: "V3", ...formalMonthlyFields(formal) };
  if (level) filter.identityLevel = level;
  const keyword = text(input.keyword);
  if (keyword.length > 100) throw business("INVALID_REQUEST", "搜索关键词过长");
  if (keyword) {
    const expression = new db.RegExp({ regexp: keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), options: "i" });
    const matchingUsers = db.collection(USERS).where(command.or({ nickname: expression }, { phone: expression }));
    const count = await matchingUsers.count();
    // Keep the SDK's `in` operand bounded; never silently truncate results.
    if (count.total > MAX_PAGE_SIZE) throw business("SEARCH_TOO_BROAD", "匹配用户过多，请输入更精确的昵称或手机号");
    if (!count.total) return { list: [], page: currentPage, pageSize, total: 0, hasMore: false };
    const users = await matchingUsers.limit(MAX_PAGE_SIZE).get();
    if (users.data.length !== count.total) throw business("SEARCH_RETRY", "用户数据发生变化，请重试查询");
    filter.userId = command.in(users.data.map((user) => user._id));
  }
  const collection = db.collection("v3EconomicMembers").where(filter);
  const [count, result] = await Promise.all([
    collection.count(), collection.orderBy("createdAt", "desc").orderBy("_id", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  if (!result.data.length) return { list: [], page: currentPage, pageSize, total: count.total, hasMore: currentPage * pageSize < count.total };
  const ids = result.data.map((member) => member.userId);
  const [users, identities] = await Promise.all([
    db.collection(USERS).where({ _id: command.in(ids) }).limit(MAX_PAGE_SIZE).get(),
    db.collection("v3InitialMemberIdentities").where({ _id: command.in(ids.map((id) => `INITIAL_MEMBER:${id}`)) }).limit(MAX_PAGE_SIZE).get()
  ]);
  const userMap = new Map(users.data.map((user) => [user._id, user]));
  const identityMap = new Map(identities.data.map((identity) => [identity._id, identity]));
  const list = result.data.map((member) => {
    const user = userMap.get(member.userId);
    const identity = identityMap.get(`INITIAL_MEMBER:${member.userId}`);
    if ((!user && member.isTestData !== true) || member._id !== `V3_MEMBER:${member.userId}` || !["MEMBER", "DISTRICT", "CITY", "PROVINCE"].includes(member.identityLevel)
      || (formal && (!user || user.isTestData === true || user.fundDomain === "TEST_SIMULATION"
        || !matchesFundDomain(member, true) || !matchesFundDomain(identity, true)))
      || !Number.isSafeInteger(member.lifetimePerformanceFen) || member.lifetimePerformanceFen < 0
      || !identity || identity.domain !== "V3" || identity.userId !== member.userId || identity.memberId !== member._id
      || identity.type !== "INITIAL_MEMBER" || identity.level !== "MEMBER" || !identity.createdAt || !identity.effectiveAt) {
      throw business("V3_MEMBER_INCONSISTENT", "V3会员资料异常，请核查身份记录");
    }
    const phone = user && user.phone;
    return { _id: member.userId, nickname: user ? user.nickname || "微信用户" : "隔离测试会员", avatarUrl: user && user.avatarUrl || "",
      maskedPhone: formal && !/^\d{11}$/.test(String(phone || "")) ? "" : maskPhone(phone),
      syntheticTestMember: !user,
      identityLevel: member.identityLevel, identityLevelSince: member.identityLevelSince || null, lifetimePerformanceFen: member.lifetimePerformanceFen };
  });
  return { list, page: currentPage, pageSize, total: count.total, hasMore: currentPage * pageSize < count.total };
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

async function repairPerformanceForOrder(input, context) {
  await assertAdmin(context); const orderId = text(input.orderId); if (!orderId) throw business("INVALID_REQUEST", "订单参数无效");
  const order = await findOne(db.collection(ORDERS), { _id: orderId }); if (!order) throw business("ORDER_NOT_FOUND", "订单不存在"); if (order.status !== "RECEIVED") throw business("ORDER_NOT_RECEIVED", "仅已完成订单可补建业绩");
  const result = await recordPerformanceIfNeeded({ db, order });
  console.log("[admin-agent-repair]", JSON.stringify({ orderId, result: result.alreadyExists ? "alreadyExists" : "recorded" }));
  return result;
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = isFormalMonthlyRuntime(process.env, context);
  const formalRead = process.env.V3_FORMAL_ADMIN_RELEASE === "enabled" && inFormalEnvironment(process.env, context);
  if (!test && !formal && !formalRead) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用代理管理服务");
  try {
    const input = params(event); let data;
    if (!test) {
      if (formalRead && input.action === "listV3Agents") return success({ ...await listV3Agents(input, context, true), formalV3: true });
      if (formalRead && input.action === "getV3AgentDetail") return success({ ...await getV3AgentDetail(input, context, true), formalV3: true, canApproveManualGrade: formal });
      if (formalRead && input.action === "getV3ReferralInfo") {
        const read = input.includeReceipt === true ? getV3ReferralWithReceipt : getV3ReferralInfo;
        return success({ ...await read(input, context, true), formalV3: true });
      }
      if (formalRead && input.action === "listV3DirectMembers") return success({ ...await listV3DirectMembers(input, context, true), formalV3: true });
      if (formalRead && input.action === "listManualV3Grades") return success({ ...await listManualV3Grades(input, context, true), formalV3: true });
      if (formal && input.action === "approveManualV3Grade") return success(await approveManualV3Grade(input, context, true));
      if (formal && input.action === "processV3MonthlyPromotion") return success(await processV3MonthlyPromotion(context, true));
      return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    switch (input.action) {
      case "listAgents": data = await listAgents(input, context); break;
      case "listV3Agents": data = await listV3Agents(input, context); break;
      case "getAgentDetail": data = await getAgentDetail(input, context); break;
      case "getV3AgentDetail": data = await getV3AgentDetail(input, context); break;
      case "getV3ReferralInfo": data = input.includeReceipt === true
        ? await getV3ReferralWithReceipt(input, context, false) : await getV3ReferralInfo(input, context); break;
      case "listV3DirectMembers": data = await listV3DirectMembers(input, context); break;
      case "approveManualV3Grade": data = await approveManualV3Grade(input, context); break;
      case "processV3MonthlyPromotion": data = await processV3MonthlyPromotion(context); break;
      case "listManualV3Grades": data = await listManualV3Grades(input, context); break;
      case "getPerformanceDetail": data = await getPerformanceDetail(input, context); break;
      case "getLevelHistory": data = await getLevelHistory(input, context); break;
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
