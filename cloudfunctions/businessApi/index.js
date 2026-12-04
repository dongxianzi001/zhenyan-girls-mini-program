const { isTestRuntime } = require("./_shared/test-runtime");
const { inFormalEnvironment } = require("./_shared/v3-formal-order-runtime");
const cloud = require("wx-server-sdk");
const { resolveWechatOpenId, assertWechatUserIdentity } = require("./_shared/wechat-identity");
const { AGENT_LEVEL, getPeriodKey } = require("./_shared/agent-level");
const {
  REWARD_TYPES,
  asNumber,
  maskPhone,
  maskNickname,
  mergeQualificationRules,
  getQuarterProgress,
  getPermanentGrowth,
  buildRewardSummary,
  summarizeTeamOrders
} = require("./_shared/business-center");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const command = db.command;
const aggregate = command.aggregate;
const COLLECTIONS = {
  users: "users",
  orders: "orders",
  profiles: "agentProfiles",
  quarterly: "quarterlyPerformance",
  performance: "performanceRecords",
  ledgers: "rewardLedgers",
  wallets: "wallets",
  settings: "systemSettings"
};
const MAX_PAGE_SIZE = 30;
const QUERY_BATCH_SIZE = 20;
const MAX_TEAM_MEMBERS = 2000;
const MAX_TEAM_ORDERS = 3000;

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }
function business(code, message) { const error = new Error(message); error.isBusinessError = true; error.code = code; return error; }
function input(event) { return event.data && typeof event.data === "object" ? Object.assign({}, event, event.data) : event; }
function text(value) { return String(value || "").trim(); }
function page(value, fallback) { const number = Number(value); return Number.isInteger(number) && number > 0 ? number : fallback; }
function chunks(values, size) { const result = []; for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size)); return result; }
function normalizeStatus(value) { return value === "INACTIVE" ? "INACTIVE" : "ACTIVE"; }

function openid() {
  return resolveWechatOpenId(cloud, business);
}

async function findOne(collection, query) {
  const result = await collection.where(query).limit(1).get();
  return result.data[0] || null;
}

async function currentUser() {
  const currentOpenid = openid();
  const result = await db.collection(COLLECTIONS.users).where({ openid: currentOpenid }).limit(2).get();
  if (result.data.length > 1) throw business("USER_IDENTITY_AMBIGUOUS", "用户身份存在重复记录，请联系管理员");
  const user = result.data[0];
  if (!user) throw business("USER_NOT_FOUND", "用户资料不存在，请重新进入小程序后重试");
  return assertWechatUserIdentity(user, currentOpenid, business);
}

async function readAll(collection, query, cap) {
  const rows = [];
  let skip = 0;
  const limit = Math.min(100, cap || 100);
  while (rows.length < (cap || 100)) {
    const result = await collection.where(query).skip(skip).limit(Math.min(limit, (cap || 100) - rows.length)).get();
    rows.push.apply(rows, result.data);
    if (result.data.length < limit) break;
    skip += result.data.length;
  }
  return rows;
}

async function rowsByIds(collectionName, ids, field) {
  const result = [];
  for (const batch of chunks([...new Set((ids || []).filter(Boolean))], QUERY_BATCH_SIZE)) {
    if (!batch.length) continue;
    const rows = await db.collection(collectionName).where({ [field || "_id"]: command.in(batch) }).limit(100).get();
    result.push.apply(result, rows.data);
  }
  return result;
}

async function collectDescendants(rootUserId) {
  const visited = new Set([rootUserId]);
  const descendants = [];
  let frontier = [{ userId: rootUserId, depth: 0 }];
  while (frontier.length && descendants.length < MAX_TEAM_MEMBERS) {
    const next = [];
    for (const parentBatch of chunks(frontier, QUERY_BATCH_SIZE)) {
      const parentDepth = parentBatch.reduce((map, item) => { map[item.userId] = item.depth; return map; }, {});
      const childRows = await readAll(
        db.collection(COLLECTIONS.users),
        { referrerUserId: command.in(parentBatch.map((item) => item.userId)) },
        Math.min(MAX_TEAM_MEMBERS - descendants.length, 500)
      );
      for (const child of childRows) {
        if (visited.has(child._id)) continue;
        visited.add(child._id);
        const item = Object.assign({}, child, { depth: Number(parentDepth[child.referrerUserId] || 0) + 1 });
        descendants.push(item);
        next.push({ userId: child._id, depth: item.depth });
        if (descendants.length >= MAX_TEAM_MEMBERS) break;
      }
    }
    frontier = next;
  }
  return { list: descendants, truncated: frontier.length > 0 || descendants.length >= MAX_TEAM_MEMBERS };
}

async function getQualificationRules() {
  const setting = await findOne(db.collection(COLLECTIONS.settings), { key: "agentQualificationRules" });
  return mergeQualificationRules(setting && setting.value);
}

async function rewardAggregate(userId) {
  const result = await db.collection(COLLECTIONS.ledgers).aggregate()
    .match({ userId })
    .group({ _id: { rewardType: "$rewardType", status: "$status" }, amountFen: aggregate.sum("$amountFen"), count: aggregate.sum(1) })
    .end();
  return result.list || [];
}

async function orderStatusAggregate(userOpenid) {
  const result = await db.collection(COLLECTIONS.orders).aggregate()
    .match({ openid: userOpenid })
    .group({ _id: "$status", count: aggregate.sum(1) })
    .end();
  const counts = { all: 0, PENDING_PAYMENT: 0, PAYMENT_REVIEW: 0, PAID: 0, SHIPPED: 0, RECEIVED: 0, REFUND_REVIEW: 0, REFUND_PENDING: 0, REFUNDING: 0, REFUNDED: 0, CLOSED: 0 };
  (result.list || []).forEach((item) => { counts[item._id] = asNumber(item.count); counts.all += asNumber(item.count); });
  counts.REFUND = counts.REFUND_REVIEW + counts.REFUND_PENDING + counts.REFUNDING + counts.REFUNDED;
  return counts;
}

function profileView(user, profile) {
  const current = profile || {};
  return {
    _id: user._id,
    nickname: user.nickname || "微信用户",
    avatarUrl: user.avatarUrl || "",
    maskedPhone: maskPhone(user.phone),
    inviteCode: user.inviteCode || "",
    participantStatus: normalizeStatus(user.participantStatus),
    identityLevel: current.identityLevel || AGENT_LEVEL.MEMBER,
    settlementLevel: current.settlementLevel || AGENT_LEVEL.MEMBER
  };
}

async function getMyDashboard() {
  const user = await currentUser();
  const periodKey = getPeriodKey(new Date());
  const [profile, quarterly, wallet, rules, orderCounts, rewardRows, directCount, team] = await Promise.all([
    findOne(db.collection(COLLECTIONS.profiles), { userId: user._id }),
    findOne(db.collection(COLLECTIONS.quarterly), { userId: user._id, periodKey }),
    findOne(db.collection(COLLECTIONS.wallets), { userId: user._id }),
    getQualificationRules(),
    orderStatusAggregate(user.openid),
    rewardAggregate(user._id),
    db.collection(COLLECTIONS.users).where({ referrerUserId: user._id }).count(),
    collectDescendants(user._id)
  ]);
  const safeProfile = profile || { identityLevel: AGENT_LEVEL.MEMBER, settlementLevel: AGENT_LEVEL.MEMBER };
  const safeQuarterly = quarterly || { periodKey, personalPerformanceFen: 0, downlinePerformanceFen: 0, teamPerformanceFen: 0, settlementLevel: safeProfile.settlementLevel || AGENT_LEVEL.MEMBER };
  const rewardSummary = buildRewardSummary(rewardRows, safeProfile.identityLevel);
  const referrer = user.referrerUserId ? await findOne(db.collection(COLLECTIONS.users), { _id: user.referrerUserId }) : null;
  const referrerProfile = referrer ? await findOne(db.collection(COLLECTIONS.profiles), { userId: referrer._id }) : null;
  const effectiveOrders = await db.collection(COLLECTIONS.performance).where({ ancestorUserIds: user._id, periodKey }).count();
  const activeTeamCount = team.list.filter((item) => normalizeStatus(item.participantStatus) === "ACTIVE").length;
  return {
    profile: profileView(user, safeProfile),
    quarterProgress: getQuarterProgress(safeProfile, safeQuarterly, rules),
    permanentGrowth: getPermanentGrowth(safeProfile, rules),
    walletSummary: {
      availableBalanceFen: asNumber(wallet && wallet.availableBalanceFen),
      frozenBalanceFen: asNumber(wallet && wallet.frozenBalanceFen)
    },
    rewardSummary,
    orderSummary: { counts: orderCounts },
    teamSummary: {
      quarterPerformanceFen: asNumber(safeQuarterly.downlinePerformanceFen),
      quarterTeamPerformanceFen: asNumber(safeQuarterly.teamPerformanceFen),
      effectiveOrderCount: effectiveOrders.total,
      directCount: directCount.total,
      teamCount: team.list.length,
      activeTeamCount,
      inactiveTeamCount: team.list.length - activeTeamCount,
      truncated: team.truncated
    },
    referrerSummary: referrer ? {
      nickname: referrer.nickname || "微信用户",
      avatarUrl: referrer.avatarUrl || "",
      maskedPhone: maskPhone(referrer.phone),
      contactPhone: "",
      identityLevel: referrerProfile && referrerProfile.identityLevel || AGENT_LEVEL.MEMBER,
      participantStatus: normalizeStatus(referrer.participantStatus),
      boundAt: user.referralBoundAt || null,
      canCopyPhone: false
    } : null,
    qualificationRules: rules
  };
}

function rewardView(item) {
  const snapshot = item.ruleSnapshot || {};
  return {
    _id: item._id,
    rewardType: item.rewardType,
    amountFen: asNumber(item.amountFen),
    status: item.status,
    description: item.description || "",
    sourceOrderId: item.sourceOrderId || "",
    sourceOrderNo: item.sourceOrderNo || "",
    createdAt: item.createdAt,
    settledAt: item.settledAt || null,
    detail: {
      directOrderIndex: asNumber(snapshot.directOrderIndex),
      rateBps: asNumber(snapshot.rateBps),
      periodKey: snapshot.periodKey || "",
      packageName: snapshot.packageName || snapshot.productName || ""
    }
  };
}

async function listMyRewards(params) {
  const user = await currentUser();
  const currentPage = page(params.page, 1);
  const pageSize = Math.min(page(params.pageSize, 15), MAX_PAGE_SIZE);
  const rewardType = text(params.rewardType);
  if (rewardType && !REWARD_TYPES.includes(rewardType)) throw business("INVALID_REWARD_TYPE", "奖励类型无效");
  const query = { userId: user._id };
  if (rewardType) query.rewardType = rewardType;
  const collection = db.collection(COLLECTIONS.ledgers).where(query);
  const [count, rows] = await Promise.all([
    collection.count(),
    collection.orderBy("createdAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  return { list: rows.data.map(rewardView), page: currentPage, pageSize, total: count.total, hasMore: currentPage * pageSize < count.total };
}

async function memberMetrics(users, periodKey) {
  const userIds = users.map((item) => item._id);
  const quarterlyPromise = userIds.length
    ? db.collection(COLLECTIONS.quarterly).where({ userId: command.in(userIds), periodKey }).limit(100).get()
    : { data: [] };
  const [profiles, quarterlyRows, performanceResult, quarterPerformanceResult, directResult] = await Promise.all([
    rowsByIds(COLLECTIONS.profiles, userIds, "userId"),
    quarterlyPromise,
    userIds.length ? db.collection(COLLECTIONS.performance).aggregate().match({ buyerUserId: command.in(userIds) }).group({ _id: "$buyerUserId", count: aggregate.sum(1) }).end() : { list: [] },
    userIds.length ? db.collection(COLLECTIONS.performance).aggregate().match({ buyerUserId: command.in(userIds), periodKey }).group({ _id: "$buyerUserId", count: aggregate.sum(1) }).end() : { list: [] },
    userIds.length ? db.collection(COLLECTIONS.users).aggregate().match({ referrerUserId: command.in(userIds) }).group({ _id: "$referrerUserId", count: aggregate.sum(1) }).end() : { list: [] }
  ]);
  const profileMap = profiles.reduce((map, item) => { map[item.userId] = item; return map; }, {});
  const quarterlyMap = quarterlyRows.data.reduce((map, item) => { map[item.userId] = item; return map; }, {});
  const performanceMap = (performanceResult.list || []).reduce((map, item) => { map[item._id] = asNumber(item.count); return map; }, {});
  const quarterPerformanceMap = (quarterPerformanceResult.list || []).reduce((map, item) => { map[item._id] = asNumber(item.count); return map; }, {});
  const directMap = (directResult.list || []).reduce((map, item) => { map[item._id] = asNumber(item.count); return map; }, {});
  return { profileMap, quarterlyMap, performanceMap, quarterPerformanceMap, directMap };
}

function memberView(user, metrics, directContact) {
  const profile = metrics.profileMap[user._id] || {};
  const quarterly = metrics.quarterlyMap[user._id] || {};
  const participantStatus = normalizeStatus(user.participantStatus);
  const canCopyPhone = false;
  return {
    _id: user._id,
    nickname: user.nickname || "微信用户",
    avatarUrl: user.avatarUrl || "",
    maskedPhone: maskPhone(user.phone),
    contactPhone: "",
    canCopyPhone,
    identityLevel: profile.identityLevel || AGENT_LEVEL.MEMBER,
    participantStatus,
    depth: asNumber(user.depth) || 1,
    boundAt: user.referralBoundAt || null,
    personalPerformanceFen: asNumber(profile.cumulativePersonalPerformanceFen),
    teamPerformanceFen: asNumber(profile.cumulativeDownlinePerformanceFen),
    cumulativeBusinessPerformanceFen: asNumber(profile.cumulativePersonalPerformanceFen) + asNumber(profile.cumulativeDownlinePerformanceFen),
    quarterTeamPerformanceFen: asNumber(quarterly.downlinePerformanceFen),
    quarterPersonalPerformanceFen: asNumber(quarterly.personalPerformanceFen),
    quarterBusinessPerformanceFen: asNumber(quarterly.teamPerformanceFen),
    quarterEffectiveOrderCount: metrics.quarterPerformanceMap[user._id] || 0,
    effectiveOrderCount: metrics.performanceMap[user._id] || 0,
    directCount: metrics.directMap[user._id] || 0
  };
}

function filterMembers(rows, params) {
  const keyword = text(params.keyword).toLowerCase();
  const participantStatus = text(params.participantStatus).toUpperCase();
  const identityLevel = text(params.identityLevel).toUpperCase();
  const depthScope = text(params.depthScope).toUpperCase();
  return rows.filter((item) => {
    if (participantStatus && normalizeStatus(item.participantStatus) !== participantStatus) return false;
    if (identityLevel && String(item.identityLevel || AGENT_LEVEL.MEMBER).toUpperCase() !== identityLevel) return false;
    if (depthScope === "DIRECT" && asNumber(item.depth) !== 1) return false;
    if (depthScope === "SECOND" && asNumber(item.depth) !== 2) return false;
    if (depthScope === "DEEP" && asNumber(item.depth) < 3) return false;
    if (!keyword) return true;
    const haystack = `${item.nickname || ""} ${String(item.phone || "").slice(-4)}`.toLowerCase();
    return haystack.includes(keyword);
  });
}

async function listMembers(params, directOnly) {
  const user = await currentUser();
  const currentPage = page(params.page, 1);
  const pageSize = Math.min(page(params.pageSize, 15), MAX_PAGE_SIZE);
  let source;
  let truncated = false;
  if (directOnly) {
    source = await readAll(db.collection(COLLECTIONS.users), { referrerUserId: user._id }, MAX_TEAM_MEMBERS);
    source = source.map((item) => Object.assign({}, item, { depth: 1 }));
  } else {
    const team = await collectDescendants(user._id);
    source = team.list;
    truncated = team.truncated;
  }
  const profileRows = await rowsByIds(COLLECTIONS.profiles, source.map((item) => item._id), "userId");
  const profileMap = profileRows.reduce((map, item) => { map[item.userId] = item; return map; }, {});
  source = source.map((item) => Object.assign({}, item, { identityLevel: profileMap[item._id] && profileMap[item._id].identityLevel || AGENT_LEVEL.MEMBER }));
  const filtered = filterMembers(source, params);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const metrics = await memberMetrics(pageRows, getPeriodKey(new Date()));
  return {
    list: pageRows.map((item) => memberView(item, metrics, asNumber(item.depth) === 1)),
    page: currentPage,
    pageSize,
    total: filtered.length,
    hasMore: currentPage * pageSize < filtered.length,
    truncated,
    periodKey: getPeriodKey(new Date())
  };
}

async function getMyTeamMemberDetail(params) {
  const user = await currentUser();
  const targetUserId = text(params.targetUserId);
  if (!targetUserId) throw business("INVALID_REQUEST", "请选择团队成员");
  const team = await collectDescendants(user._id);
  const target = team.list.find((item) => item._id === targetUserId);
  if (!target) throw business("FORBIDDEN", "无权查看该成员经营档案");
  const periodKey = getPeriodKey(new Date());
  const metrics = await memberMetrics([target], periodKey);
  return { member: memberView(target, metrics, asNumber(target.depth) === 1), periodKey };
}

async function listMyTeamOrders(params) {
  const user = await currentUser();
  const currentPage = page(params.page, 1);
  const pageSize = Math.min(page(params.pageSize, 15), MAX_PAGE_SIZE);
  const team = await collectDescendants(user._id);
  const teamUsers = team.list.filter((item) => item.openid);
  const orders = [];
  let scannedOrderCount = 0;
  for (const batch of chunks(teamUsers.map((item) => item.openid), QUERY_BATCH_SIZE)) {
    const rows = await readAll(db.collection(COLLECTIONS.orders), { openid: command.in(batch) }, MAX_TEAM_ORDERS - scannedOrderCount);
    scannedOrderCount += rows.length;
    // This endpoint authorizes through legacy referral relationships only.
    // Never reveal V3 or unknown-domain orders through those relationships.
    orders.push.apply(orders, rows.filter((order) => order.economicDomain == null || order.economicDomain === "" || order.economicDomain === "V2"));
    if (scannedOrderCount >= MAX_TEAM_ORDERS) break;
  }
  orders.sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
  const performanceRows = await readAll(db.collection(COLLECTIONS.performance), { ancestorUserIds: user._id }, MAX_TEAM_ORDERS);
  const performanceByOrderId = performanceRows.reduce((map, item) => { map[item.orderId] = item; return map; }, {});
  const userByOpenid = teamUsers.reduce((map, item) => { map[item.openid] = item; return map; }, {});
  const start = (currentPage - 1) * pageSize;
  const pageRows = orders.slice(start, start + pageSize);
  return {
    list: pageRows.map((order) => {
      const buyer = userByOpenid[order.openid] || {};
      const performance = performanceByOrderId[order._id];
      return {
        _id: order._id,
        orderNo: order.orderNo || "",
        status: order.status || "",
        payAmountFen: asNumber(order.payAmountFen),
        performanceFen: asNumber(performance && performance.performanceFen),
        isPerformanceRecorded: Boolean(performance),
        productName: order.packageName || (order.items && order.items[0] && order.items[0].name) || "商品订单",
        buyerNickname: maskNickname(buyer.nickname),
        createdAt: order.createdAt,
        receivedAt: order.receivedAt || null
      };
    }),
    summaries: summarizeTeamOrders(orders, performanceByOrderId, new Date()),
    page: currentPage,
    pageSize,
    total: orders.length,
    hasMore: currentPage * pageSize < orders.length,
    truncated: team.truncated || scannedOrderCount >= MAX_TEAM_ORDERS
  };
}

exports.main = async (event = {}, context = {}) => {
  // Older production clients still use these read-only historical views.
  if (!isTestRuntime(process.env, context) && !inFormalEnvironment(process.env, context)) {
    return failure("BUSINESS_ENVIRONMENT_REQUIRED", "当前环境不支持经营数据查询");
  }
  try {
    const params = input(event);
    if (params.action === "getMyDashboard") return success(await getMyDashboard());
    if (params.action === "listMyRewards") return success(await listMyRewards(params));
    if (params.action === "listMyDirectMembers") return success(await listMembers(params, true));
    if (params.action === "listMyTeamMembers") return success(await listMembers(params, false));
    if (params.action === "getMyTeamMemberDetail") return success(await getMyTeamMemberDetail(params));
    if (params.action === "listMyTeamOrders") return success(await listMyTeamOrders(params));
    return failure("INVALID_REQUEST", "不支持的请求类型");
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    console.error("businessApi failed", error);
    return failure("INTERNAL_ERROR", "经营数据加载失败，请稍后重试");
  }
};
