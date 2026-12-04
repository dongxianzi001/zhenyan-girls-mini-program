const { isTestRuntime } = require("./_shared/test-runtime");
const { isFormalOrderRuntime, matchesFundDomain, formalCloudFile } = require("./_shared/v3-formal-order-runtime");
const cloud = require("wx-server-sdk");
const { randomBytes } = require("crypto");
const { resolveWechatOpenId, assertWechatUserIdentity } = require("./_shared/wechat-identity");
const { memberForUser, referralFundScope, receivedReferralBlock, setV3ReferralCandidate } = require("./_shared/v3-referral-candidate");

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
  const result = await db.collection(USERS).where({ openid }).limit(2).get();
  if (result.data.length > 1) throw createBusinessError("USER_IDENTITY_AMBIGUOUS", "用户身份存在重复记录");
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
  const result = await database.collection(ORDERS).where({
    openid,
    status: db.command.in(INVITE_WINDOW_CLOSED_ORDER_STATUSES)
  }).limit(1).get();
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

async function getMyReferralInfo(formal) {
  const user = await getCurrentUser();
  const member = await memberForUser(db, user, formal);
  const fund = referralFundScope(db, formal);
  const [directCountResult, relations, candidates] = await Promise.all([
    db.collection("v3ReferralRelations").where({ ...fund, domain: "V3", referrerMemberId: member._id }).count(),
    db.collection("v3ReferralRelations").where({ _id: `V3_RELATION:${member._id}` }).limit(1).get(),
    db.collection("v3ReferralCandidates").where({ _id: `V3_CANDIDATE:${member._id}` }).limit(1).get()
  ]);
  const relation = relations.data[0];
  if (Boolean(member.referrerMemberId) !== Boolean(relation)
    || (relation && (!matchesFundDomain(relation, formal) || relation.domain !== "V3" || relation.memberId !== member._id || relation.referrerMemberId !== member.referrerMemberId))) {
    throw createBusinessError("V3_REFERRAL_INCONSISTENT", "推荐关系数据异常，请联系管理员");
  }
  const candidateRecord = candidates.data[0];
  const receiptBlock = !relation && await receivedReferralBlock(db, db, member, candidateRecord, formal);
  const canAcceptInvite = !relation && !receiptBlock && user.status === "active";
  let referrer = null;
  let candidate = null;
  if (candidateRecord && !receiptBlock && (!matchesFundDomain(candidateRecord, formal) || candidateRecord.domain !== "V3" || candidateRecord.memberId !== member._id)) {
    throw createBusinessError("V3_REFERRAL_CANDIDATE_INVALID", "候选推荐关系数据异常");
  }
  const parentId = relation ? relation.referrerMemberId : canAcceptInvite && candidateRecord && candidateRecord.referrerMemberId;
  if (parentId) {
    const parentResult = await db.collection("v3EconomicMembers").where({ _id: parentId, domain: "V3" }).limit(1).get();
    const parent = parentResult.data[0];
    const parentUser = parent && await getUserById(parent.userId);
    if (!parentUser || !matchesFundDomain(parent, formal)) throw createBusinessError("V3_REFERRAL_MEMBER_INVALID", "推荐人信息异常");
    if (relation) referrer = Object.assign({ boundAt: relation.boundAt }, publicUser(parentUser));
    else candidate = Object.assign({ referrerUserId: parentUser._id, identityLevel: parent.identityLevel }, publicUser(parentUser));
  }

  return {
    inviteCode: user.inviteCode || "",
    referrer,
    candidate,
    canAcceptInvite,
    inviteUnavailableReason: relation ? "BOUND" : user.status !== "active" ? "ACCOUNT_INACTIVE" : receiptBlock ? "WINDOW_CLOSED" : "",
    ...(receiptBlock ? { receiptReferralStatus: receiptBlock } : {}),
    directCount: directCountResult.total
  };
}

async function getMyV3Growth(formal) {
  const user = await getCurrentUser();
  const member = await memberForUser(db, user, formal);
  const fund = referralFundScope(db, formal);
  if (!["MEMBER", "DISTRICT", "CITY", "PROVINCE"].includes(member.identityLevel)
    || !Number.isSafeInteger(member.lifetimePerformanceFen) || member.lifetimePerformanceFen < 0) {
    throw createBusinessError("V3_MEMBER_INCONSISTENT", "V3成长数据异常，请联系管理员");
  }
  const [relations, qualifications] = await Promise.all([
    db.collection("v3ReferralRelations").where({ ...fund, domain: "V3", referrerMemberId: member._id }).count(),
    db.collection("v3DirectRecruitQualifications").where({ ...fund, domain: "V3", referrerMemberId: member._id }).count()
  ]);
  return { identityLevel: member.identityLevel, lifetimePerformanceFen: member.lifetimePerformanceFen,
    directCount: relations.total, processedQualifiedDirectCount: qualifications.total };
}

async function listMyV3SimulatedRewards(params, collectionName) {
  const user = await getCurrentUser();
  const member = await memberForUser(db, user);
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 10), MAX_PAGE_SIZE);
  const collection = db.collection(collectionName).where({ domain: "V3", fundDomain: "TEST_SIMULATION",
    isTestData: true, beneficiaryMemberId: member._id });
  const [count, result] = await Promise.all([collection.count(), collection.orderBy("createdAt", "desc").orderBy("_id", "desc")
    .skip((page - 1) * pageSize).limit(pageSize).get()]);
  return { list: result.data.map((row) => ({ _id: row._id, amountFen: row.amountFen, settlementDate: row.settlementDate,
    status: row.status, createdAt: row.createdAt })), page, pageSize, total: count.total, hasMore: page * pageSize < count.total };
}

async function getMyInviteQrCode(formal) {
  const user = await getCurrentUser();
  if (user.status !== "active") {
    throw createBusinessError("PARTICIPANT_INACTIVE", "当前账号不可生成邀请二维码");
  }
  if (formal) await memberForUser(db, user, true);
  const qrField = formal ? "formalInviteQrFileId" : "testInviteQrFileId";
  const cached = user[qrField];
  if (cached && (!formal || formalCloudFile(cached))) return { fileID: cached };
  if (!user.inviteCode) throw createBusinessError("INVITE_CODE_MISSING", "邀请码尚未生成，请稍后重试");
  let response;
  try {
    response = await cloud.openapi.wxacode.getUnlimited({
      scene: `inviteCode=${user.inviteCode}`,
      page: "pages/home/index",
      checkPath: formal,
      envVersion: formal ? "release" : "develop",
      width: 430
    });
  } catch (error) {
    if (Number(error && (error.errCode || error.code)) === -604101 || /errCode:\s*-604101/.test(String(error && error.message || ""))) {
      throw createBusinessError("INVITE_QR_PERMISSION_MISSING", "邀请二维码暂不可用，请联系管理员检查云调用权限");
    }
    throw error;
  }
  const buffer = response && (response.buffer || response);
  if (!buffer) throw createBusinessError("QR_CODE_FAILED", "邀请二维码生成失败");
  const folder = formal ? "invite-qrcodes-formal-v3" : "invite-qrcodes-test-v3";
  const uploaded = await cloud.uploadFile({ cloudPath: `${folder}/${randomBytes(16).toString("hex")}.png`, fileContent: buffer });
  if (!uploaded?.fileID || (formal && !formalCloudFile(uploaded.fileID))) throw createBusinessError("QR_CODE_FAILED", "邀请二维码生成失败");
  await db.collection(USERS).doc(user._id).update({ data: { [qrField]: uploaded.fileID, updatedAt: db.serverDate() } });
  return { fileID: uploaded.fileID };
}

async function listMyDirectReferrals(params, formal) {
  const user = await getCurrentUser();
  const member = await memberForUser(db, user, formal);
  const fund = referralFundScope(db, formal);
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_PAGE_SIZE);
  const includeInactive = params.includeInactive === true;
  const collection = db.collection("v3ReferralRelations").where({ ...fund, domain: "V3", referrerMemberId: member._id });
  // CloudBase limits a single query result; load every page before applying
  // the historical inactive filter so totals and pagination stay accurate.
  const relations = [];
  const batchSize = 50;
  for (;;) {
    const result = await collection.orderBy("boundAt", "desc").orderBy("_id", "desc").skip(relations.length).limit(batchSize).get();
    relations.push(...result.data);
    if (result.data.length < batchSize) break;
    if (relations.length >= 5000) throw createBusinessError("V3_REFERRAL_LIST_TOO_LARGE", "直属成员过多，请联系管理员查看");
  }
  const resolveRelation = async (relation) => {
    const result = await db.collection("v3EconomicMembers").where({ _id: relation.memberId, domain: "V3" }).limit(1).get();
    const child = result.data[0];
    if (!matchesFundDomain(child, formal) || child.referrerMemberId !== member._id) throw createBusinessError("V3_REFERRAL_INCONSISTENT", "推荐关系数据异常");
    const direct = await getUserById(child.userId);
    if (!direct) throw createBusinessError("V3_REFERRAL_MEMBER_INVALID", "直属会员资料异常");
    return Object.assign({}, direct, { referralBoundAt: relation.boundAt });
  };
  const resolved = [];
  for (let offset = 0; offset < relations.length; offset += 20) {
    resolved.push(...await Promise.all(relations.slice(offset, offset + 20).map(resolveRelation)));
  }
  const directUsers = includeInactive ? resolved : resolved.filter((item) => item.status === "active");
  const listResult = { data: directUsers.slice((page - 1) * pageSize, page * pageSize) };
  return {
    list: listResult.data.map((item) => ({
      _id: item._id,
      nickname: item.nickname || "微信用户",
      avatarUrl: item.avatarUrl || "",
      participantStatus: item.status === "active" ? "ACTIVE" : "INACTIVE",
      boundAt: item.referralBoundAt
    })),
    page,
    pageSize,
    total: directUsers.length,
    hasMore: page * pageSize < directUsers.length
  };
}

// Presentation-only traversal; it does not determine W/M markets or rewards.
async function listMyV3Team(params, formal) {
  const user = await getCurrentUser();
  const root = await memberForUser(db, user, formal);
  const fund = referralFundScope(db, formal);
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_PAGE_SIZE);
  const overview = params.scope === "overview";
  const directOnly = params.scope === "direct" || (formal && !overview);
  const visited = new Set([root._id]);
  const rows = [];
  let frontier = [root._id];
  let depth = 0;
  while (frontier.length) {
    depth += 1;
    if (depth > 100) throw createBusinessError("V3_REFERRAL_DEPTH_EXCEEDED", "推荐关系层级异常");
    const next = [];
    for (const parentId of frontier) {
      let offset = 0;
      for (;;) {
        const result = await db.collection("v3ReferralRelations").where({ ...fund, domain: "V3", referrerMemberId: parentId })
          .orderBy("boundAt", "desc").orderBy("_id", "desc").skip(offset).limit(50).get();
        for (const relation of result.data) {
          if (typeof relation.memberId !== "string" || relation._id !== `V3_RELATION:${relation.memberId}`
            || visited.has(relation.memberId)) throw createBusinessError("V3_REFERRAL_INCONSISTENT", "推荐关系数据异常");
          visited.add(relation.memberId);
          if (visited.size > 2001) throw createBusinessError("V3_REFERRAL_LIST_TOO_LARGE", "团队成员过多，请联系管理员查看");
        }
        for (let start = 0; start < result.data.length; start += 20) {
          const children = await Promise.all(result.data.slice(start, start + 20).map(async (relation) => {
            const childResult = await db.collection("v3EconomicMembers").where({ _id: relation.memberId, domain: "V3" }).limit(1).get();
            const child = childResult.data[0];
            if (!matchesFundDomain(child, formal) || child.referrerMemberId !== parentId || typeof child.userId !== "string"
              || child._id !== `V3_MEMBER:${child.userId}` || !["MEMBER", "DISTRICT", "CITY", "PROVINCE"].includes(child.identityLevel)) {
              throw createBusinessError("V3_REFERRAL_INCONSISTENT", "推荐关系数据异常");
            }
            if (overview && depth > 1) return { memberId: child._id, row: null };
            const childUser = await getUserById(child.userId);
            if (!childUser) throw createBusinessError("V3_REFERRAL_MEMBER_INVALID", "团队会员资料异常");
            return { memberId: child._id, row: { _id: child.userId, nickname: childUser.nickname || "微信用户", avatarUrl: childUser.avatarUrl || "",
              identityLevel: child.identityLevel, participantStatus: childUser.status === "active" ? "ACTIVE" : "INACTIVE",
              depth, boundAt: relation.boundAt } };
          }));
          for (const child of children) {
            if (child.row) rows.push(child.row);
            next.push(child.memberId);
          }
        }
        offset += result.data.length;
        if (result.data.length < 50) break;
      }
    }
    frontier = directOnly ? [] : next;
  }
  return { list: rows.slice((page - 1) * pageSize, page * pageSize), page, pageSize,
    total: rows.length, hasMore: page * pageSize < rows.length,
    ...(overview ? { inviteCode: user.inviteCode || "", teamTotal: visited.size - 1,
      directCount: rows.length, indirectCount: visited.size - 1 - rows.length } : {}) };
}

// Resolve each V3 edge server-side before exposing a descendant's profile.
async function getMyV3TeamMember(params, formal) {
  const viewer = await getCurrentUser();
  const root = await memberForUser(db, viewer, formal);
  const targetId = String(params.targetUserId || "").trim();
  if (!targetId || targetId.length > 128 || targetId === viewer._id) throw createBusinessError("INVALID_REQUEST", "成员信息无效");
  const targetUser = await getUserById(targetId);
  if (!targetUser) throw createBusinessError("FORBIDDEN", "无权查看该成员");
  const target = await memberForUser(db, targetUser, formal);
  if (!["MEMBER", "DISTRICT", "CITY", "PROVINCE"].includes(target.identityLevel)) throw createBusinessError("V3_REFERRAL_INCONSISTENT", "成员身份异常");
  const seen = new Set(); let current = target; let depth = 0; let targetBoundAt = null;
  while (current._id !== root._id) {
    if (seen.has(current._id) || depth >= 100) throw createBusinessError("V3_REFERRAL_INCONSISTENT", "推荐关系数据异常");
    seen.add(current._id);
    const rel = (await db.collection("v3ReferralRelations").where({ _id: `V3_RELATION:${current._id}` }).limit(1).get()).data[0];
    if (!rel) throw createBusinessError("FORBIDDEN", "无权查看该成员");
    if (!matchesFundDomain(rel, formal) || rel.domain !== "V3" || rel.memberId !== current._id || !current.referrerMemberId || rel.referrerMemberId !== current.referrerMemberId) {
      throw createBusinessError("V3_REFERRAL_INCONSISTENT", "推荐关系数据异常");
    }
    if ((formal || params.scope === "direct") && rel.referrerMemberId !== root._id) {
      throw createBusinessError("FORBIDDEN", "只能查看直属成员的资料");
    }
    if (depth === 0) targetBoundAt = rel.boundAt;
    depth++;
    const rows = await db.collection("v3EconomicMembers").where({ _id: rel.referrerMemberId, domain: "V3" }).limit(1).get();
    current = rows.data[0];
    if (!matchesFundDomain(current, formal) || typeof current.userId !== "string" || current._id !== `V3_MEMBER:${current.userId}`) throw createBusinessError("V3_REFERRAL_INCONSISTENT", "推荐关系数据异常");
  }
  return { member: { nickname: targetUser.nickname || "微信用户", avatarUrl: targetUser.avatarUrl || "",
    identityLevel: target.identityLevel, participantStatus: targetUser.status === "active" ? "ACTIVE" : "INACTIVE", depth, boundAt: targetBoundAt } };
}

// Read access follows the chain frozen at receipt, not a caller-supplied user
// ID or a legacy/current relationship that may have changed since the order.
async function listMyV3ReceivedTeamOrders(params, formal) {
  const user = await getCurrentUser();
  const member = await memberForUser(db, user, formal);
  const fund = referralFundScope(db, formal);
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 15), 30);
  if (page > 1000) throw createBusinessError("INVALID_REQUEST", "页码超出范围");
  const events = await db.collection("v3EconomicEvents")
    .where({ ...fund, domain: "V3", type: "ORDER_RECEIVED", ancestorMemberIds: member._id })
    .orderBy("receivedAt", "desc").orderBy("_id", "desc").skip((page - 1) * pageSize).limit(pageSize + 1).get();
  const pageEvents = events.data.slice(0, pageSize);
  const list = await Promise.all(pageEvents.map(async (event) => {
    if (!matchesFundDomain(event, formal) || event.baseline !== "V3-BUSINESS-BASELINE-20261031-REV2" || event._id !== `ORDER_RECEIVED:${event.orderId}`
      || !Array.isArray(event.ancestorMemberIds) || !event.ancestorMemberIds.includes(member._id)
      || event.ancestorMemberIds.includes(event.buyerMemberId) || new Set(event.ancestorMemberIds).size !== event.ancestorMemberIds.length
      || !Number.isSafeInteger(event.amountFen) || event.amountFen <= 0 || !(event.receivedAt instanceof Date)
      || !Number.isFinite(event.receivedAt.getTime())) throw createBusinessError("V3_ORDER_EVIDENCE_INVALID", "团队订单记录异常，请联系管理员");
    const result = await db.collection(ORDERS).where({ _id: event.orderId }).limit(1).get();
    const order = result.data[0];
    if (!matchesFundDomain(order, formal) || order.economicDomain !== "V3" || order.businessBaseline !== event.baseline || order.status !== "RECEIVED"
      || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId || order.goodsAmountFen !== event.amountFen
      || !(order.receivedAt instanceof Date) || order.receivedAt.getTime() !== event.receivedAt.getTime()) {
      throw createBusinessError("V3_ORDER_EVIDENCE_INVALID", "团队订单记录异常，请联系管理员");
    }
    return { _id: event.orderId, amountFen: event.amountFen, receivedAt: event.receivedAt };
  }));
  return { list, page, pageSize, hasMore: events.data.length > pageSize };
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = isFormalOrderRuntime(process.env, context);
  if (!test && !formal) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用推荐服务");
  try {
    const params = getParams(event);
    if (formal && !["verifyInvite", "acceptInvite", "acceptSharedInvite", "getMyReferralInfo", "getMyV3Growth", "getMyInviteQrCode",
      "getMyTeamDashboard", "listMyDirectReferrals", "listMyV3Team", "getMyV3TeamMember", "listMyV3ReceivedTeamOrders"].includes(params.action)) {
      return failure("INVALID_REQUEST", "当前正式商城不支持此操作");
    }
    let data;
    switch (params.action) {
      case "verifyInvite":
      case "acceptInvite":
        data = await setV3ReferralCandidate({ db, openid: getOpenid(), inviteCode: normalizeInviteCode(params.inviteCode), formal,
          verifyOnly: params.action === "verifyInvite",
          expectedReferrerUserId: params.action === "acceptInvite" ? params.expectedReferrerUserId : undefined });
        break;
      case "acceptSharedInvite": data = await setV3ReferralCandidate({ db, openid: getOpenid(), inviteCode: normalizeInviteCode(params.inviteCode), preserveExisting: true, formal }); break;
      case "getMyReferralInfo": data = await getMyReferralInfo(formal); break;
      case "getMyTeamDashboard": {
        const user = await getCurrentUser();
        const root = await memberForUser(db, user, formal);
        const raw = require("@cloudbase/node-sdk").init({env: process.env.SCF_NAMESPACE || process.env.TCB_ENV}).database();
        const run = async (table, pipeline) => (await raw.collection(table).options({raw:true}).aggregate(pipeline).end()).data;
        data = await require("./team-dashboard").teamDashboard({ db, run, user, root, formal, params });
        break;
      }
      case "getMyV3Growth": data = await getMyV3Growth(formal); break;
      case "listMyV3SimulatedTeamRewards": data = await listMyV3SimulatedRewards(params, "v3SimulatedTeamRewards"); break;
      case "listMyV3SimulatedDirectRewards": data = await listMyV3SimulatedRewards(params, "v3SimulatedDirectRewards"); break;
      case "getMyInviteQrCode": data = await getMyInviteQrCode(formal); break;
      case "listMyDirectReferrals": data = await listMyDirectReferrals(params, formal); break;
      case "listMyV3Team": data = await listMyV3Team(params, formal); break;
      case "getMyV3TeamMember": data = await getMyV3TeamMember(params, formal); break;
      case "listMyV3ReceivedTeamOrders": data = await listMyV3ReceivedTeamOrders(params, formal); break;
      default: return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    console.error("referralApi failed", error && error.message);
    return failure("INTERNAL_ERROR", "推荐服务暂不可用，请稍后重试");
  }
};
