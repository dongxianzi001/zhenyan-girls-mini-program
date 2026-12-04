const { simulatedWeeklyPostingStatuses } = require("./_shared/v3-weekly-posted-status");
const { isTestRuntime } = require("./_shared/test-runtime");
const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");
const { recordRewardsIfEligible } = require("./_shared/reward-service");
const { processOrderRewards } = require("./_shared/order-reward-processing");
const { calculateQuarterSettlementPreview } = require("./_shared/quarter-settlement");
const { settleRewardLedger, adjustWallet } = require("./_shared/wallet-service");
const { startWithdrawReview, approveWithdraw, releaseWithdraw, completeWithdraw,
  advanceFormalWithdraw, isFormalWalletRuntime, normalizeAccountInfo } = require("./_shared/withdraw-service");
const { openBankAccount } = require("./_shared/formal-bank-vault");
const { approveReplacementInTransaction, participantStatus } = require("./_shared/replacement-service");
const { runTransactionWithRetry, normalizeTransactionErrorCode } = require("./_shared/transaction-retry");
const { createSimulatedDirectReward } = require("./_shared/v3-simulated-direct");
const { recordV3LifetimePerformance } = require("./_shared/v3-lifetime-performance");
const { previewSimulatedNationalMonth } = require("./_shared/v3-national-simulated-preview");
const { isFormalNationalPreviewRuntime, previewFormalNationalMonth } = require("./_shared/v3-formal-national-preview");
const { isFormalOrderRuntime } = require("./_shared/v3-formal-order-runtime");
const { previewNationalSales } = require("./_shared/v3-national-sales-preview");
const { postSimulatedNationalMonth } = require("./_shared/v3-national-simulated-post");
const { validSimulatedNationalRun } = require("./_shared/v3-national-simulated-proof");
const { createHash } = require("crypto");
const { runSimulatedWeek } = require("./_shared/v3-weekly-simulated-coordinator");
const { cutoff } = require("./_shared/v3-receipt-week-fence");
const { previewSimulatedPeer } = require("./_shared/v3-simulated-peer-preview");
const { postSimulatedPeer } = require("./_shared/v3-simulated-peer-post");
const { listV3RewardSources, getV3PromotionResults } = require("./v3-operations-reports");
const { monthlyWalletSettlement } = require("./_shared/v3-formal-monthly-wallet");
const { proofRef, storePayoutProof, readPayoutProof } = require("./v3-payout-proof");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const ORDERS = "orders";
const USERS = "users";
const REGION_AGENTS = "regionAgents";
const LEDGERS = "rewardLedgers";
const AUDIT_LOGS = "adminAuditLogs";
const PROFILES = "agentProfiles";
const QUARTERLY = "quarterlyPerformance";
const QUARTER_SETTLEMENTS = "quarterSettlements";
const WALLETS = "wallets";
const WALLET_RECORDS = "walletRecords";
const WITHDRAW_REQUESTS = "withdrawRequests";
const PERFORMANCE_RECORDS = "performanceRecords";
const REPLACEMENT_RECORDS = "replacementRecords";
const command = db.command;
const MAX_PAGE_SIZE = 100;
const EXPORT_LIMIT = 5000;
const REWARD_TYPES = ["DIRECT_REWARD", "TEAM_REWARD", "CITY_REWARD", "PROVINCE_REWARD", "CITY_UMBRELLA_REWARD", "PROVINCE_UMBRELLA_REWARD"];

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }
function business(code, message) { const error = new Error(message); error.isBusinessError = true; error.code = code; return error; }
function params(event) { return event.data && typeof event.data === "object" ? Object.assign({}, event, event.data) : event; }
function page(value, fallback) { const number = Number(value); return Number.isInteger(number) && number > 0 ? number : fallback; }
function text(value) { return String(value || "").trim(); }
function maskPhone(value) { const phone = String(value || ""); return phone.length >= 7 ? phone.slice(0, 3) + "****" + phone.slice(-4) : ""; }
function maskIdentifier(value) { const source = text(value); return source.length > 8 ? source.slice(0, 3) + "****" + source.slice(-3) : "***"; }

function dateBoundary(value, endOfDay) {
  const source = text(value);
  if (!source) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(source)) throw business("INVALID_DATE_RANGE", "时间范围格式无效");
  const date = new Date(`${source}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+08:00`);
  if (Number.isNaN(date.getTime())) throw business("INVALID_DATE_RANGE", "时间范围格式无效");
  return date;
}

function dateRange(input) {
  const start = dateBoundary(input.startDate, false);
  const end = dateBoundary(input.endDate, true);
  if (start && end && start > end) throw business("INVALID_DATE_RANGE", "开始时间不能晚于结束时间");
  if (!start) return end ? command.lte(end) : null;
  if (!end) return command.gte(start);
  return command.gte(start).and(command.lte(end));
}

function auditData(identity, action, targetType, targetId, before, after) {
  const operatorId = identity.uid || identity.openId || "";
  return {
    action,
    targetType,
    targetId,
    operatorType: identity.uid ? "uid" : "openid",
    operatorIdMasked: maskIdentifier(operatorId),
    before: before || null,
    after: after || null,
    createdAt: db.serverDate()
  };
}

function safeUser(user) {
  return user ? { _id: user._id, nickname: user.nickname || "微信用户", avatarUrl: user.avatarUrl || "", maskedPhone: maskPhone(user.phone) } : null;
}

async function findOne(collection, query) {
  const result = await collection.where(query).limit(1).get();
  return result.data[0] || null;
}

async function getFormalWeeklySettlement(input, context) {
  await assertAdmin(context);
  const week = text(input.settlementDate);
  let cutoffAt;
  try { cutoffAt = cutoff(week); }
  catch { throw business("INVALID_REQUEST", "请选择有效的周三结算日期"); }
  const currentPage = page(input.page, 1);
  if (currentPage > 1000) throw business("INVALID_REQUEST", "页码超出范围");
  const pageSize = 20;
  const scope = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
  const teamQuery = db.collection("v3FormalTeamSources").where({ ...scope, week });
  let receiptProgress;
  if (input.includeMarketTasks === true) {
    const events = db.collection("v3EconomicEvents").where({ ...scope, type: "ORDER_RECEIVED",
      receivedAt: db.command.gt(new Date(+cutoffAt - 7 * 86400000)).and(db.command.lte(cutoffAt)) });
    const [count, pageRows, check] = await Promise.all([events.count(), events.orderBy("_id", "asc").skip((currentPage - 1) * pageSize).limit(pageSize).get(),
      findOne(db.collection("v3FormalSettlementRuns"), { ...scope, _id: "V3_FORMAL_TEAM_WEEK:" + week })]);
    const rows = await Promise.all(pageRows.data.map(async event => {
      const [task, source] = await Promise.all([
        findOne(db.collection("v3EconomicTasks"), { ...scope, _id: "V3_TASK:MARKET_FORMAL:" + event._id }),
        findOne(db.collection("v3FormalTeamSources"), { ...scope, _id: "V3_FORMAL_TEAM_SOURCE:" + event._id })]);
      return { orderId: event.orderId, status: source?.walletPostingStatus === "COMPLETE" ? "COMPLETE" :
        (!task || (task.status !== "DONE" && task.lastErrorCode) || source?.lastPostingErrorCode) ? "FAILED" : "PENDING",
        reason: !task ? "MISSING_MARKET_TASK" : source?.lastPostingErrorCode || (task.status !== "DONE" && task.lastErrorCode) || "" };
    }));
    receiptProgress = { rows, total: count.total, checkedCount: check?.checkedCount || 0, complete: check?.status === "COMPLETE" };
  }
  const [run, count, team] = await Promise.all([
    findOne(db.collection("v3FormalSettlementRuns"), { ...scope, _id: `V3_FORMAL_DIRECT_WEEK:${week}`, settlementDate: week }),
    teamQuery.count(), teamQuery.orderBy("_id", "asc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  const validCount = (value) => Number.isSafeInteger(value) && value >= 0;
  const invalid = () => business("FORMAL_WEEK_INCONSISTENT", "正式周结记录异常，请核对结算来源");
  let direct = null;
  if (run) {
    const { status, receiptCount, itemCount, totalFen, snapshotVerified, postedNextIndex, postedTotalFen, walletPostingStatus } = run;
    if (!["PREPARING", "SETTLEMENT_COMPLETE"].includes(status) || ![receiptCount, itemCount, totalFen].every(validCount)) throw invalid();
    const verified = status === "SETTLEMENT_COMPLETE";
    if (verified !== snapshotVerified || (verified && (!validCount(postedNextIndex) || postedNextIndex > itemCount
      || !validCount(postedTotalFen) || postedTotalFen > totalFen
      || walletPostingStatus !== (postedNextIndex === itemCount ? "COMPLETE" : "PENDING")
      || (walletPostingStatus === "COMPLETE" && postedTotalFen !== totalFen)))) throw invalid();
    direct = { status, receiptCount, itemCount, totalFen, postedCount: verified ? postedNextIndex : null,
      postedTotalFen: verified ? postedTotalFen : null, walletPostingStatus: verified ? walletPostingStatus : null };
  }
  const rows = team.data.map(({ _id, eventId, orderId, recipients, walletPostingStatus, postedTotalFen }) => {
    if (typeof orderId !== "string" || !orderId || eventId !== `ORDER_RECEIVED:${orderId}` || _id !== `V3_FORMAL_TEAM_SOURCE:${eventId}`
      || !["PENDING", "COMPLETE"].includes(walletPostingStatus) || !Array.isArray(recipients) || recipients.length > 3
      || !recipients.every((row) => validCount(row?.amountFen))) throw invalid();
    const totalFen = recipients.reduce((sum, row) => sum + row.amountFen, 0);
    const complete = walletPostingStatus === "COMPLETE";
    if (!validCount(totalFen) || (complete && postedTotalFen !== totalFen)) throw invalid();
    return { orderId, recipientCount: recipients.length, walletPostingStatus, totalFen, postedTotalFen: complete ? postedTotalFen : null };
  });
  return { formalWeekly: true, settlementDate: week, cutoffAt: cutoffAt.toISOString(), direct, receiptProgress, team: { rows, pageSize, total: count.total } };
}

async function listV3SimulatedDirectRewards(input, context) {
  await assertAdmin(context);
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const eventId = text(input.eventId);
  if (eventId && (!eventId.startsWith("ORDER_RECEIVED:") || eventId.length <= "ORDER_RECEIVED:".length || eventId.length > 200)) {
    throw business("INVALID_REQUEST", "收货事件标识无效");
  }
  const query = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true };
  if (eventId) query.eventId = eventId;
  const collection = db.collection("v3SimulatedDirectRewards").where(query);
  const [count, records] = await Promise.all([
    collection.count(),
    collection.orderBy("createdAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  return { list: records.data.map((row) => ({ _id: row._id, type: row.type, eventId: row.eventId,
    orderId: row.orderId, beneficiaryMemberId: row.beneficiaryMemberId, amountFen: row.amountFen,
    settlementDate: row.settlementDate, status: row.status, createdAt: row.createdAt })),
    eventId, page: currentPage, pageSize, total: count.total, hasMore: currentPage * pageSize < count.total };
}

async function listV3SimulatedTeamRewards(input, context) {
  await assertAdmin(context);
  const eventId = text(input.eventId);
  if (!eventId.startsWith("ORDER_RECEIVED:") || eventId.length <= "ORDER_RECEIVED:".length || eventId.length > 200) {
    throw business("INVALID_REQUEST", "收货事件标识无效");
  }
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const collection = db.collection("v3SimulatedTeamRewards").where({ domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId });
  const [count, records] = await Promise.all([
    collection.count(), collection.orderBy("_id", "asc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  return { eventId, list: records.data.map((row) => ({ _id: row._id, type: row.type, eventId: row.eventId,
    orderId: row.orderId, beneficiaryMemberId: row.beneficiaryMemberId, level: row.level, amountFen: row.amountFen,
    settlementDate: row.settlementDate, status: row.status })), page: currentPage, pageSize,
    total: count.total, hasMore: currentPage * pageSize < count.total };
}

async function listV3SimulatedWeeklyPosted(input, context) {
  await assertAdmin(context);
  const settlementDate = text(input.settlementDate);
  try { cutoff(settlementDate); } catch (_) { throw business("INVALID_SETTLEMENT_DATE", "请选择有效的周三结算日期"); }
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const collection = db.collection("v3SimulatedWeeklyPosted").where({ domain: "V3", fundDomain: "TEST_SIMULATION",
    isTestData: true, status: "SIMULATED_POSTED", settlementDate });
  const [count, records] = await Promise.all([
    collection.count(), collection.orderBy("_id", "asc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  const statuses = await simulatedWeeklyPostingStatuses(db, records.data);
  return { list: records.data.map((row, index) => ({ _id: row._id, type: row.type, beneficiaryMemberId: row.beneficiaryMemberId,
    amountFen: row.amountFen, settlementDate: row.settlementDate, simulationStatus: statuses[index] })), page: currentPage, pageSize,
    total: count.total, hasMore: currentPage * pageSize < count.total };
}

async function findAll(collection, query) {
  const list = [];
  let skip = 0;
  while (true) {
    const result = await collection.where(query || {}).skip(skip).limit(MAX_PAGE_SIZE).get();
    list.push.apply(list, result.data);
    if (result.data.length < MAX_PAGE_SIZE) return list;
    skip += result.data.length;
  }
}

function validatePeriodKey(value) {
  const periodKey = text(value);
  if (!/^\d{4}-Q[1-4]$/.test(periodKey)) throw business("INVALID_PERIOD", "季度格式无效");
  return periodKey;
}

function periodRank(periodKey) {
  const [year, quarter] = periodKey.match(/^(\d{4})-Q([1-4])$/).slice(1);
  return Number(year) * 4 + Number(quarter);
}

function currentPeriodKey() {
  const now = new Date();
  const chinaNow = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return `${chinaNow.getUTCFullYear()}-Q${Math.floor(chinaNow.getUTCMonth() / 3) + 1}`;
}

function assertClosedPeriod(periodKey) {
  if (periodRank(periodKey) >= periodRank(currentPeriodKey())) throw business("PERIOD_NOT_CLOSED", "仅可生成已结束季度的结算");
}

function quarterSettlementKey(periodKey, userId) { return `QUARTER:${periodKey}:${userId}`; }
function teamRewardLedgerKey(periodKey, userId) { return `QUARTER:${periodKey}:TEAM_REWARD:${userId}`; }

async function assertAdmin(context) {
  const result = await adminIdentity.isAdmin(db, context);
  if (!result.isAdmin) throw business("ADMIN_FORBIDDEN", "当前账号没有管理权限");
  return result.identity;
}

async function repairRewardsForOrder(input, context) {
  const identity = await assertAdmin(context);
  const orderId = String(input.orderId || "").trim();
  if (!orderId) throw business("INVALID_REQUEST", "订单参数无效");
  const result = await db.collection(ORDERS).where({ _id: orderId }).limit(1).get();
  const order = result.data[0];
  if (!order) throw business("ORDER_NOT_FOUND", "订单不存在");
  if (order.status !== "RECEIVED") throw business("ORDER_NOT_RECEIVED", "仅已完成订单可补算奖励");
  const rewards = await recordRewardsIfEligible({ db, order });
  const operatorType = identity.uid ? "uid" : "openid";
  console.log("[admin-reward-repair]", JSON.stringify({ orderId: order._id, created: rewards.created.length, existing: rewards.existing.length, operatorType, timestamp: new Date().toISOString() }));
  return rewards;
}

async function retryIncompleteOrderRewards(input, context) {
  const identity = await assertAdmin(context);
  throw business("LEGACY_REWARD_DISABLED", "旧奖励补算已关闭，历史记录仅供查询");
  const orderId = text(input.orderId);
  if (!orderId) throw business("INVALID_REQUEST", "订单参数无效");
  const before = await findOne(db.collection(ORDERS), { _id: orderId });
  if (!before) throw business("ORDER_NOT_FOUND", "订单不存在");
  if (before.status !== "RECEIVED") throw business("ORDER_NOT_RECEIVED", "仅已完成订单可执行奖励补偿");

  let processing;
  try {
    processing = await processOrderRewards({ db, orderId });
  } catch (error) {
    if (error && ["TRANSACTION_BUSY", "TRANSACTION_CONFLICT"].includes(error.code)) {
      throw business(error.code, "奖励处理暂时繁忙，可重新补偿");
    }
    if (["ORDER_NOT_FOUND", "ORDER_NOT_RECEIVED", "REWARD_RULE_VERSION_MISSING"].includes(error && error.code)) {
      throw business(error.code, error.code === "REWARD_RULE_VERSION_MISSING" ? "订单奖励规则版本未冻结，禁止猜测补算" : "订单不满足奖励补偿条件");
    }
    throw error;
  }

  const after = processing.order || await findOne(db.collection(ORDERS), { _id: orderId });
  if (!processing.inProgress && !processing.alreadyCompleted) await db.collection(AUDIT_LOGS).add({ data: auditData(
    identity,
    "RETRY_INCOMPLETE_ORDER_REWARDS",
    "ORDER",
    orderId,
    { status: before.status, rewardProcessingStatus: before.rewardProcessing && before.rewardProcessing.status || "MISSING" },
    {
      status: after.status,
      rewardProcessingStatus: after.rewardProcessing && after.rewardProcessing.status || "",
      createdRewardCount: processing.rewards.created.length,
      existingRewardCount: processing.rewards.existing.length,
      alreadyCompleted: processing.alreadyCompleted === true
    }
  ) });
  return {
    orderId,
    rewardProcessing: after.rewardProcessing || null,
    created: processing.rewards.created,
    existing: processing.rewards.existing,
    alreadyCompleted: processing.alreadyCompleted === true,
    inProgress: processing.inProgress === true
  };
}

function replacementUserSummary(user) {
  return user ? { _id: user._id, nickname: user.nickname || "微信用户", avatarUrl: user.avatarUrl || "", identityLevel: user.identityLevel || "MEMBER", participantStatus: participantStatus(user), referrerUserId: user.referrerUserId || "" } : null;
}

async function getReplacementMetrics(userId) {
  const [orders, directMembers, profile] = await Promise.all([
    db.collection(ORDERS).where({ buyerUserId: userId, status: "RECEIVED" }).count(),
    db.collection(USERS).where({ referrerUserId: userId }).count(),
    findOne(db.collection(PROFILES), { userId })
  ]);
  return { receivedOrderCount: orders.total, directMemberCount: directMembers.total, teamPerformanceFen: Number(profile && profile.teamPerformanceFen || 0), hasTeam: directMembers.total > 0 };
}

async function listReplacementRecords(input, context) {
  await assertAdmin(context);
  const current = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const status = text(input.status);
  if (status && !["PENDING", "APPROVED", "REJECTED", "CANCELLED"].includes(status)) throw business("INVALID_REQUEST", "顶替申请状态无效");
  const collection = db.collection(REPLACEMENT_RECORDS).where(status ? { status } : {});
  const [countResult, listResult] = await Promise.all([collection.count(), collection.orderBy("createdAt", "desc").skip((current - 1) * pageSize).limit(pageSize).get()]);
  const userIds = Array.from(new Set(listResult.data.flatMap((item) => [item.originalUserId, item.replacementUserId, item.referrerUserId])));
  const users = await Promise.all(userIds.map((userId) => findOne(db.collection(USERS), { _id: userId })));
  const usersById = new Map(users.filter(Boolean).map((user) => [user._id, replacementUserSummary(user)]));
  return { list: listResult.data.map((item) => Object.assign({}, item, { originalUser: usersById.get(item.originalUserId) || null, replacementUser: usersById.get(item.replacementUserId) || null, referrerUser: usersById.get(item.referrerUserId) || null })), page: current, pageSize, total: countResult.total };
}

async function getReplacementRecordDetail(input, context) {
  await assertAdmin(context);
  const recordId = text(input.recordId);
  if (!recordId) throw business("INVALID_REQUEST", "顶替申请参数无效");
  const record = await findOne(db.collection(REPLACEMENT_RECORDS), { _id: recordId });
  if (!record) throw business("REPLACEMENT_NOT_FOUND", "顶替申请不存在");
  const [original, replacement, referrer, originalMetrics, replacementMetrics] = await Promise.all([
    findOne(db.collection(USERS), { _id: record.originalUserId }), findOne(db.collection(USERS), { _id: record.replacementUserId }), findOne(db.collection(USERS), { _id: record.referrerUserId }), getReplacementMetrics(record.originalUserId), getReplacementMetrics(record.replacementUserId)
  ]);
  return { record, originalUser: Object.assign(replacementUserSummary(original) || {}, { metrics: originalMetrics }), replacementUser: Object.assign(replacementUserSummary(replacement) || {}, { metrics: replacementMetrics }), referrerUser: replacementUserSummary(referrer), warning: originalMetrics.hasTeam ? "原成员存在历史直属/团队关系，本次顶替不会迁移这些关系。" : "" };
}

async function approveReplacementRecord(input, context) {
  const identity = await assertAdmin(context);
  throw business("REPLACEMENT_POLICY_UNDECIDED", "人员顶替政策尚未确认，历史记录仅供查询");
  const recordId = text(input.recordId);
  const reviewRemark = text(input.reviewRemark).slice(0, 300);
  if (!recordId) throw business("INVALID_REQUEST", "顶替申请参数无效");
  const transactionResult = await runTransactionWithRetry(db, async (transaction) => {
    const record = await findOne(transaction.collection(REPLACEMENT_RECORDS), { _id: recordId });
    if (!record) throw business("REPLACEMENT_NOT_FOUND", "顶替申请不存在");
    const operatorId = identity.uid || identity.openId || "";
    const approved = await approveReplacementInTransaction({ db, transaction, record, reviewedBy: operatorId, reviewRemark });
    if (approved.idempotent) return approved;
    await transaction.collection(AUDIT_LOGS).add({ data: auditData(identity, "APPROVE_REPLACEMENT", "REPLACEMENT_RECORD", recordId, approved.beforeSnapshot, approved.afterSnapshot) });
    return approved;
  }, { step: "approve-replacement" });
  return transactionResult.result || transactionResult;
}

async function rejectReplacementRecord(input, context) {
  const identity = await assertAdmin(context);
  throw business("REPLACEMENT_POLICY_UNDECIDED", "人员顶替政策尚未确认，历史记录仅供查询");
  const recordId = text(input.recordId);
  const reviewRemark = text(input.reviewRemark).slice(0, 300);
  if (!recordId || !reviewRemark) throw business("INVALID_REQUEST", "请填写拒绝原因");
  const result = await runTransactionWithRetry(db, async (transaction) => {
    const record = await findOne(transaction.collection(REPLACEMENT_RECORDS), { _id: recordId });
    if (!record) throw business("REPLACEMENT_NOT_FOUND", "顶替申请不存在");
    if (record.status === "REJECTED") return { replacement: record, idempotent: true };
    if (record.status !== "PENDING") throw business("REPLACEMENT_NOT_PENDING", "仅待审核申请可以拒绝");
    const operatorId = identity.uid || identity.openId || "";
    const after = { status: "REJECTED", reviewedBy: operatorId, reviewRemark };
    await transaction.collection(REPLACEMENT_RECORDS).doc(recordId).update({ data: Object.assign({}, after, { reviewedAt: db.serverDate(), updatedAt: db.serverDate() }) });
    await transaction.collection(AUDIT_LOGS).add({ data: auditData(identity, "REJECT_REPLACEMENT", "REPLACEMENT_RECORD", recordId, { status: record.status }, after) });
    return { replacement: Object.assign({}, record, after), idempotent: false };
  }, { step: "reject-replacement" });
  return result.result || result;
}

async function userMap(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return {};
  const result = await db.collection(USERS).where({ _id: command.in(ids) }).limit(MAX_PAGE_SIZE).get();
  return result.data.reduce((map, user) => { map[user._id] = safeUser(user); return map; }, {});
}

async function listRewardLedgers(input, context) {
  await assertAdmin(context);
  const rewardType = text(input.rewardType);
  const status = text(input.status);
  if (rewardType && !REWARD_TYPES.includes(rewardType)) throw business("INVALID_REWARD_TYPE", "奖励类型无效");
  if (status && !["PENDING", "SETTLED", "CANCELLED"].includes(status)) throw business("INVALID_REWARD_STATUS", "奖励状态无效");
  const query = {};
  if (rewardType) query.rewardType = rewardType;
  if (status) query.status = status;
  const range = dateRange(input);
  if (range) query.createdAt = range;
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const collection = db.collection(LEDGERS).where(query);
  const [countResult, result] = await Promise.all([
    collection.count(),
    collection.orderBy("createdAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  const users = await userMap(result.data.map((item) => item.userId));
  return {
    list: result.data.map((item) => Object.assign({}, item, { user: users[item.userId] || null })),
    page: currentPage,
    pageSize,
    total: countResult.total
  };
}

function rewardLedgerQuery(input) {
  const rewardType = text(input.rewardType);
  const status = text(input.status);
  if (rewardType && !REWARD_TYPES.includes(rewardType)) throw business("INVALID_REWARD_TYPE", "奖励类型无效");
  if (status && !["PENDING", "SETTLED", "CANCELLED"].includes(status)) throw business("INVALID_REWARD_STATUS", "奖励状态无效");
  const query = {};
  if (rewardType) query.rewardType = rewardType;
  if (status) query.status = status;
  const range = dateRange(input);
  if (range) query.createdAt = range;
  return query;
}

async function exportRewardLedgers(input, context) {
  await assertAdmin(context);
  const rows = await db.collection(LEDGERS).where(rewardLedgerQuery(input)).orderBy("createdAt", "desc").limit(EXPORT_LIMIT).get();
  const users = await userMap(rows.data.map((item) => item.userId));
  return { list: rows.data.map((item) => Object.assign({}, item, { user: users[item.userId] || null })), limited: rows.data.length === EXPORT_LIMIT };
}

async function exportWalletRecords(input, context) {
  await assertAdmin(context);
  const rows = await db.collection(WALLET_RECORDS).where({}).orderBy("createdAt", "desc").limit(EXPORT_LIMIT).get();
  const users = await userMap(rows.data.map((item) => item.userId));
  return { list: rows.data.map((item) => Object.assign({}, item, { user: users[item.userId] || null })), limited: rows.data.length === EXPORT_LIMIT };
}

async function exportWithdrawRequests(input, context) {
  await assertAdmin(context);
  const status = withdrawStatus(input.status);
  const rows = await db.collection(WITHDRAW_REQUESTS).where(status ? { status } : {}).orderBy("createdAt", "desc").limit(EXPORT_LIMIT).get();
  const users = await userMap(rows.data.map((item) => item.userId));
  return { list: rows.data.map((item) => historicalWithdrawView(item, users[item.userId] || null)), limited: rows.data.length === EXPORT_LIMIT };
}

async function getBusinessAuditTrail(input, context) {
  await assertAdmin(context);
  const orderId = text(input.orderId);
  const orderNo = text(input.orderNo);
  if (!orderId && !orderNo) throw business("INVALID_REQUEST", "请输入订单号或订单ID");
  const order = await findOne(db.collection(ORDERS), orderId ? { _id: orderId } : { orderNo });
  if (!order) throw business("ORDER_NOT_FOUND", "订单不存在");
  const ledgerRows = await db.collection(LEDGERS).where({ sourceOrderId: order._id }).orderBy("createdAt", "asc").limit(MAX_PAGE_SIZE).get();
  const performanceRecord = await findOne(db.collection(PERFORMANCE_RECORDS), { orderId: order._id });
  const ledgers = ledgerRows.data;
  const ledgerIds = ledgers.map((item) => item._id);
  const walletRows = ledgerIds.length ? await db.collection(WALLET_RECORDS).where({ sourceType: "REWARD_LEDGER", sourceId: command.in(ledgerIds) }).orderBy("createdAt", "asc").limit(MAX_PAGE_SIZE).get() : { data: [] };
  const userIds = [...new Set(ledgers.map((item) => item.userId).filter(Boolean))];
  const withdrawRows = userIds.length ? await db.collection(WITHDRAW_REQUESTS).where({ userId: command.in(userIds) }).orderBy("createdAt", "desc").limit(MAX_PAGE_SIZE).get() : { data: [] };
  const users = await userMap(userIds);
  const walletsByLedger = walletRows.data.reduce((map, item) => { (map[item.sourceId] || (map[item.sourceId] = [])).push(item); return map; }, {});
  const withdrawalsByUser = withdrawRows.data.reduce((map, item) => { (map[item.userId] || (map[item.userId] = [])).push(item); return map; }, {});
  return {
    order: { _id: order._id, orderNo: order.orderNo || "", status: order.status || "", economicDomain: order.economicDomain || "", payAmountFen: Number(order.payAmountFen || order.totalAmountFen || 0), packageName: order.packageName || "", rewardRuleVersion: order.rewardRuleVersion || "" },
    performanceRecord: performanceRecord ? { orderId: performanceRecord.orderId, buyerUserId: performanceRecord.buyerUserId, ancestorUserIds: performanceRecord.ancestorUserIds || [], periodKey: performanceRecord.periodKey || "" } : null,
    trails: ledgers.map((ledger) => ({ ledger, user: users[ledger.userId] || null, walletRecords: walletsByLedger[ledger._id] || [], withdrawals: withdrawalsByUser[ledger.userId] || [] }))
  };
}

async function getRewardLedgerDetail(input, context) {
  await assertAdmin(context);
  const ledgerId = text(input.ledgerId);
  if (!ledgerId) throw business("INVALID_REQUEST", "奖励流水参数无效");
  const ledger = await findOne(db.collection(LEDGERS), { _id: ledgerId });
  if (!ledger) throw business("REWARD_LEDGER_NOT_FOUND", "奖励流水不存在");
  const [user, order] = await Promise.all([
    findOne(db.collection(USERS), { _id: ledger.userId }),
    findOne(db.collection(ORDERS), { _id: ledger.sourceOrderId })
  ]);
  return {
    ledger,
    user: safeUser(user),
    order: order ? {
      _id: order._id,
      orderNo: order.orderNo || ledger.sourceOrderNo || "",
      payAmountFen: Number(order.payAmountFen || order.totalAmountFen || 0),
      status: order.status || "",
      businessType: order.businessType || "",
      packageName: order.packageName || ""
    } : null
  };
}

async function settleLedger(input, context) {
  const identity = await assertAdmin(context);
  const ledgerId = text(input.ledgerId);
  const result = await settleRewardLedger({
    db,
    ledgerId,
    createAudit: ({ ledger, wallet, record, beforeAvailableFen, afterAvailableFen }) => auditData(
      identity,
      "SETTLE_REWARD_LEDGER",
      "REWARD_LEDGER",
      ledger._id,
      { status: ledger.status, amountFen: ledger.amountFen, availableBalanceFen: beforeAvailableFen },
      { status: "SETTLED", walletId: wallet._id, walletRecordId: record._id, availableBalanceFen: afterAvailableFen }
    )
  });
  console.log("[admin-reward-settle]", JSON.stringify({ ledgerId, created: result.created, operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return result;
}

async function listWallets(input, context) {
  await assertAdmin(context);
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const collection = db.collection(WALLETS).where({});
  const [countResult, result] = await Promise.all([
    collection.count(),
    collection.orderBy("updatedAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  const users = await userMap(result.data.map((item) => item.userId));
  return {
    list: result.data.map((item) => Object.assign({}, item, { user: users[item.userId] || null })),
    page: currentPage,
    pageSize,
    total: countResult.total
  };
}

async function getWalletDetail(input, context) {
  await assertAdmin(context);
  const walletId = text(input.walletId);
  if (!walletId) throw business("INVALID_REQUEST", "钱包参数无效");
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const wallet = await findOne(db.collection(WALLETS), { _id: walletId });
  if (!wallet) throw business("WALLET_NOT_FOUND", "钱包不存在");
  const records = db.collection(WALLET_RECORDS).where({ walletId });
  const [user, countResult, result] = await Promise.all([
    findOne(db.collection(USERS), { _id: wallet.userId }),
    records.count(),
    records.orderBy("createdAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  return {
    wallet,
    user: safeUser(user),
    records: result.data,
    page: currentPage,
    pageSize,
    total: countResult.total
  };
}

async function adjustUserWallet(input, context) {
  const identity = await assertAdmin(context);
  const userId = text(input.userId);
  const direction = text(input.direction).toUpperCase();
  const description = text(input.description);
  const requestId = text(input.requestId);
  const result = await adjustWallet({
    db,
    userId,
    direction,
    amountFen: input.amountFen,
    description,
    requestId,
    createAudit: ({ wallet, record, beforeAvailableFen, afterAvailableFen }) => auditData(
      identity,
      "ADMIN_ADJUST_WALLET",
      "WALLET",
      wallet._id,
      { availableBalanceFen: beforeAvailableFen },
      { availableBalanceFen: afterAvailableFen, walletRecordId: record._id, direction: record.direction, amountFen: record.amountFen, description: record.description }
    )
  });
  console.log("[admin-wallet-adjust]", JSON.stringify({ userId: maskIdentifier(userId), direction, amountFen: Number(input.amountFen || 0), created: result.created, operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return result;
}

function withdrawStatus(value) {
  const status = text(value).toUpperCase();
  if (status && !["PENDING", "UNDER_REVIEW", "APPROVED", "REJECTED", "PAID", "CANCELLED"].includes(status)) throw business("INVALID_WITHDRAW_STATUS", "提现状态无效");
  return status;
}

function operatorSnapshot(identity) {
  return `${identity.uid ? "uid" : "openid"}:${maskIdentifier(identity.uid || identity.openId)}`;
}

function withdrawalAudit(identity, action, before, after) {
  const account = after.accountInfoSnapshot || before.accountInfoSnapshot || {};
  const cardDigits = text(account.bankCardNo || account.account).replace(/\D/g, "");
  return auditData(
    identity,
    action,
    "WITHDRAW_REQUEST",
    before._id,
    { status: before.status, amountFen: before.amountFen },
    {
      status: after.status,
      amountFen: after.amountFen,
      auditRemark: after.auditRemark || "",
      bankCardLast4: cardDigits.slice(-4),
      externalPaidAt: after.externalPaidAt || null,
      externalPaymentMethod: after.externalPaymentMethod || "",
      externalPaymentReferenceMasked: maskIdentifier(after.externalPaymentReference)
    }
  );
}

async function listWithdrawRequests(input, context) {
  await assertAdmin(context);
  const status = withdrawStatus(input.status);
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const query = status ? { status } : {};
  const collection = db.collection(WITHDRAW_REQUESTS).where(query);
  const [countResult, result] = await Promise.all([
    collection.count(),
    collection.orderBy("createdAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  const users = await userMap(result.data.map((item) => item.userId));
  return { list: result.data.map((item) => historicalWithdrawView(item, users[item.userId] || null)), page: currentPage, pageSize, total: countResult.total };
}

async function getWithdrawRequestDetail(input, context) {
  await assertAdmin(context);
  const withdrawId = text(input.withdrawId);
  if (!withdrawId) throw business("INVALID_REQUEST", "提现申请参数无效");
  const request = await findOne(db.collection(WITHDRAW_REQUESTS), { _id: withdrawId });
  if (!request) throw business("WITHDRAW_NOT_FOUND", "提现申请不存在");
  const user = await findOne(db.collection(USERS), { _id: request.userId });
  const ids = (request.walletRecordIds || []).filter(Boolean);
  const records = ids.length ? await db.collection(WALLET_RECORDS).where({ _id: command.in(ids) }).limit(MAX_PAGE_SIZE).get() : { data: [] };
  const walletRecords = records.data.map(({ recordType, amountFen, createdAt }) => ({ recordType, amountFen, createdAt }));
  return { request: historicalWithdrawView(request), user: safeUser(user), walletRecords };
}

async function reviewWithdraw(input, context) {
  const identity = await assertAdmin(context);
  const withdrawId = text(input.withdrawId);
  const result = await startWithdrawReview({
    db,
    withdrawId,
    operator: operatorSnapshot(identity),
    createAudit: (before, after) => withdrawalAudit(identity, "START_WITHDRAW_REVIEW", before, after)
  });
  console.log("[admin-withdraw]", JSON.stringify({ action: "startReview", created: result.created, operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return result;
}

async function approveWithdrawal(input, context) {
  const identity = await assertAdmin(context);
  const result = await approveWithdraw({
    db,
    withdrawId: text(input.withdrawId),
    operator: operatorSnapshot(identity),
    remark: text(input.auditRemark),
    createAudit: (before, after) => withdrawalAudit(identity, "APPROVE_WITHDRAW", before, after)
  });
  console.log("[admin-withdraw]", JSON.stringify({ action: "approve", created: result.created, operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return result;
}

async function rejectWithdrawal(input, context) {
  const identity = await assertAdmin(context);
  const result = await releaseWithdraw({
    db,
    withdrawId: text(input.withdrawId),
    status: "REJECTED",
    operator: operatorSnapshot(identity),
    remark: text(input.auditRemark),
    createAudit: (before, after) => withdrawalAudit(identity, "REJECT_WITHDRAW", before, after)
  });
  console.log("[admin-withdraw]", JSON.stringify({ action: "reject", created: result.created, operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return result;
}

async function markWithdrawalPaid(input, context) {
  const identity = await assertAdmin(context);
  const result = await completeWithdraw({
    db,
    withdrawId: text(input.withdrawId),
    operator: operatorSnapshot(identity),
    remark: text(input.auditRemark),
    paymentInfo: {
      externalPaidAt: input.externalPaidAt,
      paymentMethod: input.paymentMethod,
      externalPaymentReference: input.externalPaymentReference
    },
    createAudit: (before, after) => withdrawalAudit(identity, "MARK_WITHDRAW_PAID", before, after)
  });
  console.log("[admin-withdraw]", JSON.stringify({ action: "markPaid", created: result.created, operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return result;
}

const FORMAL_WITHDRAW_REQUESTS = "v3FormalWithdrawRequests";
const FORMAL_WITHDRAW_SCOPE = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const FORMAL_WITHDRAW_ACTIONS = new Map([
  ["startWithdrawReview", "UNDER_REVIEW"], ["approveWithdraw", "APPROVED"], ["rejectWithdraw", "REJECTED"],
  ["startWithdrawPayment", "PAYING"], ["markWithdrawPaid", "PAID"], ["markWithdrawPaymentFailed", "PAYMENT_FAILED"],
  ["returnUnpaidWithdrawal", "RETURNED"]
]);

function historicalWithdrawView(row, user) {
  const account = row.accountInfoSnapshot || {};
  const tail = text(account.bankCardNo || account.account).replace(/\D/g, "").slice(-4);
  return { _id: row._id, status: row.status, amountFen: row.amountFen, createdAt: row.createdAt,
    applicationRemark: row.applicationRemark, auditRemark: row.auditRemark, externalPaidAt: row.externalPaidAt,
    externalPaymentMethod: row.externalPaymentMethod, user,
    accountInfoSnapshot: { payeeName: account.payeeName || account.realName, bankName: account.bankName,
      bankCardNo: tail ? `**** ${tail}` : "", phone: maskPhone(account.phone) } };
}

function formalWithdrawOperator(identity) {
  const kind = identity.uid ? "uid" : "openid";
  const id = identity.uid || identity.openId;
  if (!id) throw business("ADMIN_FORBIDDEN", "当前账号没有管理权限");
  return `${kind}:${createHash("sha256").update(id).digest("hex")}`;
}

function paymentAccount(row) {
  return row.accountInfoEncrypted
    ? normalizeAccountInfo(openBankAccount(row.accountInfoEncrypted, ["withdraw", row.userId, row._id]))
    : row.accountInfoSnapshot || {};
}

function formalWithdrawView(row, { detail = false, revealCard = false } = {}) {
  const deadline = require("./withdraw-deadline").withdrawalDeadline(row.createdAt);
  const finished = row.status === "PAID" ? row.externalPaidAt : ["REJECTED","RETURNED"].includes(row.status) ? row.updatedAt : null;
  const deadlineStatus = !deadline ? "日历待核对" : (finished || new Date()) > deadline ? "已超期" : finished ? "期内办结" : "处理中";
  const account = revealCard ? paymentAccount(row) : row.accountInfoSnapshot || {};
  const last4 = text(account.bankCardNo).slice(-4);
  return {
    _id: row._id, amountFen: row.amountFen, status: row.status, createdAt: row.createdAt, deadline, deadlineStatus,
    ...(detail ? { auditRemark: row.auditRemark, applicationRemark: row.applicationRemark,
      externalPaidAt: row.externalPaidAt, externalPaymentMethod: row.externalPaymentMethod,
      externalPaymentReference: row.externalPaymentReference, externalPaidAmountFen: row.externalPaidAmountFen,
      evidenceRef: proofRef(row) ? undefined : row.evidenceRef, hasProofImage: Boolean(proofRef(row)) } : {}),
    accountInfoSnapshot: { payeeName: account.payeeName, bankName: account.bankName, bankBranch: account.bankBranch,
      bankCardNo: revealCard ? account.bankCardNo : last4 ? `**** ${last4}` : "",
      phone: maskPhone(account.phone) }
  };
}

async function handleFormalWithdraw(input, context) {
  const identity = await assertAdmin(context);
  const requests = db.collection(FORMAL_WITHDRAW_REQUESTS);
  if (input.action === "listWithdrawRequests") {
    const status = text(input.status).toUpperCase();
    if (status && !["PENDING", "UNDER_REVIEW", "APPROVED", "PAYING", "REJECTED", "PAID", "PAYMENT_FAILED", "RETURNED"].includes(status)) {
      throw business("INVALID_WITHDRAW_STATUS", "提现状态无效");
    }
    const currentPage = page(input.page, 1);
    const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
    const scope = status ? { ...FORMAL_WITHDRAW_SCOPE, status } : FORMAL_WITHDRAW_SCOPE;
    const [count, result] = await Promise.all([
      requests.where(scope).count(), requests.where(scope).orderBy("createdAt", "desc").orderBy("_id", "desc")
        .skip((currentPage - 1) * pageSize).limit(pageSize).get()
    ]);
    const users = await userMap(result.data.map((row) => row.userId));
    return { formalMode: true, list: result.data.map((row) => ({ ...formalWithdrawView(row), user: users[row.userId] || null })),
      page: currentPage, pageSize, total: count.total };
  }
  const withdrawId = text(input.withdrawId);
  const row = await findOne(requests, { ...FORMAL_WITHDRAW_SCOPE, _id: withdrawId });
  if (!row) throw business("WITHDRAW_NOT_FOUND", "提现申请不存在");
  const operator = formalWithdrawOperator(identity);
  const canRegisterPayment = ["PAYING", "PAYMENT_FAILED"].includes(row.status) && row.payingBy === operator;
  if (input.action === "getWithdrawPayoutProof") return readPayoutProof(cloud, row);
  if (input.action === "getWithdrawRequestDetail") {
    const related = { ...FORMAL_WITHDRAW_SCOPE, requestId: row._id, userId: row.userId, memberId: row.memberId, walletId: row.walletId };
    const [user, entries, audit] = await Promise.all([
      findOne(db.collection(USERS), { _id: row.userId }),
      db.collection("v3FormalWalletEntries").where(related).orderBy("createdAt", "asc").limit(5).get(),
      db.collection("v3FormalWithdrawAudit").where(related).orderBy("createdAt", "asc").limit(8).get()
    ]);
    return { formalMode: true, canRegisterPayment, request: formalWithdrawView(row, { detail: true, revealCard: canRegisterPayment && row.status === "PAYING" }), user: safeUser(user),
      walletRecords: entries.data.map((entry) => ({
        _id: entry._id, recordType: entry.type, amountFen: entry.amountFen, createdAt: entry.createdAt
      })),
      audit: audit.data.map((entry) => ({
        _id: entry._id, fromStatus: entry.fromStatus, toStatus: entry.toStatus, operator: maskIdentifier(entry.operator),
        remark: entry.remark, bankResultRef: entry.bankResultRef, createdAt: entry.createdAt
      })) };
  }
  const status = FORMAL_WITHDRAW_ACTIONS.get(input.action);
  if (status === "PAYING" && row.accountInfoEncrypted) paymentAccount(row);
  if (["PAID", "PAYMENT_FAILED"].includes(status) && row.payingBy !== operator) {
    throw business("V3_FORMAL_PAYMENT_OPERATOR_MISMATCH", "请由登记打款中的管理员记录打款结果");
  }
  let evidenceRef = input.evidenceRef;
  if (status === "PAID" && input.proofImageBase64) {
    const paidAt = new Date(input.externalPaidAt || "");
    if (input.externalPaidAmountFen !== row.amountFen || !text(input.externalPaymentReference) || !text(input.paymentMethod)
      || !(row.payingAt instanceof Date) || !Number.isFinite(paidAt.getTime()) || paidAt < row.payingAt || paidAt > new Date()) {
      throw business("INVALID_PAYMENT_EVIDENCE", "打款时间、金额或流水号不符，请核对银行回单");
    }
    evidenceRef = await storePayoutProof(cloud, row, input.proofImageBase64, input.proofMimeType);
  } else if (status === "PAID" && text(evidenceRef).startsWith("ENCRYPTED_WX_FILE:")) {
    throw business("INVALID_PAYMENT_EVIDENCE", "请通过打款凭证上传入口提供回单");
  }
  return advanceFormalWithdraw({ db, withdrawId, status, operator, remark: input.auditRemark, paymentInfo: {
    externalPaidAt: input.externalPaidAt, paymentMethod: input.paymentMethod,
    externalPaymentReference: input.externalPaymentReference, externalPaidAmountFen: input.externalPaidAmountFen, evidenceRef,
    bankResultRef: input.bankResultRef, bankResult: input.bankResult
  } });
}

async function listRegionAgents(input, context) {
  await assertAdmin(context);
  const regionLevel = text(input.regionLevel);
  const status = text(input.status);
  if (regionLevel && !["CITY", "PROVINCE"].includes(regionLevel)) throw business("INVALID_REGION", "区域级别无效");
  if (status && !["ACTIVE", "INACTIVE"].includes(status)) throw business("INVALID_REGION_STATUS", "区域负责人状态无效");
  const query = {};
  if (regionLevel) query.regionLevel = regionLevel;
  if (status) query.status = status;
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const collection = db.collection(REGION_AGENTS).where(query);
  const [countResult, result] = await Promise.all([
    collection.count(),
    collection.orderBy("updatedAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  const users = await userMap(result.data.map((item) => item.userId));
  return {
    list: result.data.map((item) => Object.assign({}, item, { user: users[item.userId] || null })),
    page: currentPage,
    pageSize,
    total: countResult.total
  };
}

async function getQuarterPreviewData(periodKey) {
  const [users, quarterlyPerformance, agentProfiles] = await Promise.all([
    findAll(db.collection(USERS), {}),
    findAll(db.collection(QUARTERLY), { periodKey }),
    findAll(db.collection(PROFILES), {})
  ]);
  const previews = calculateQuarterSettlementPreview({ periodKey, users, quarterlyPerformance, agentProfiles });
  const usersById = users.reduce((map, user) => { map[user._id] = safeUser(user); return map; }, {});
  return { previews, usersById };
}

async function listQuarterSettlementPeriods(input, context) {
  await assertAdmin(context);
  const [quarterlyPerformance, settlements] = await Promise.all([
    findAll(db.collection(QUARTERLY), {}),
    findAll(db.collection(QUARTER_SETTLEMENTS), {})
  ]);
  const periods = new Map();
  quarterlyPerformance.forEach((item) => {
    if (item.periodKey) periods.set(item.periodKey, { periodKey: item.periodKey, count: 0, generatedAt: null, statuses: [] });
  });
  settlements.forEach((item) => {
    if (!item.periodKey) return;
    const summary = periods.get(item.periodKey) || { periodKey: item.periodKey, count: 0, generatedAt: null, statuses: [] };
    summary.count += 1;
    summary.statuses.push(item.status);
    if (!summary.generatedAt || new Date(item.createdAt).getTime() > new Date(summary.generatedAt).getTime()) summary.generatedAt = item.createdAt;
    periods.set(item.periodKey, summary);
  });
  return Array.from(periods.values()).map((item) => ({
    periodKey: item.periodKey,
    count: item.count,
    generatedAt: item.generatedAt,
    status: item.statuses.includes("GENERATED") ? "GENERATED" : item.statuses.includes("SETTLED") ? "SETTLED" : item.statuses.includes("CANCELLED") ? "CANCELLED" : "PREVIEW",
    closed: periodRank(item.periodKey) < periodRank(currentPeriodKey())
  })).sort((left, right) => periodRank(right.periodKey) - periodRank(left.periodKey));
}

async function previewQuarterSettlement(input, context) {
  await assertAdmin(context);
  const periodKey = validatePeriodKey(input.periodKey);
  const { previews, usersById } = await getQuarterPreviewData(periodKey);
  return { periodKey, list: previews.map((item) => Object.assign({}, item, { user: usersById[item.userId] || null })), closed: periodRank(periodKey) < periodRank(currentPeriodKey()) };
}

async function listQuarterSettlements(input, context) {
  await assertAdmin(context);
  const periodKey = validatePeriodKey(input.periodKey);
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const collection = db.collection(QUARTER_SETTLEMENTS).where({ periodKey });
  const [countResult, result] = await Promise.all([
    collection.count(),
    collection.orderBy("createdAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  const users = await userMap(result.data.map((item) => item.userId));
  return { list: result.data.map((item) => Object.assign({}, item, { user: users[item.userId] || null })), page: currentPage, pageSize, total: countResult.total };
}

async function getQuarterSettlementDetail(input, context) {
  await assertAdmin(context);
  const settlementId = text(input.settlementId);
  if (!settlementId) throw business("INVALID_REQUEST", "季度结算参数无效");
  const settlement = await findOne(db.collection(QUARTER_SETTLEMENTS), { _id: settlementId });
  if (!settlement) throw business("QUARTER_SETTLEMENT_NOT_FOUND", "季度结算不存在");
  const [user, ledger] = await Promise.all([
    findOne(db.collection(USERS), { _id: settlement.userId }),
    findOne(db.collection(LEDGERS), { idempotencyKey: teamRewardLedgerKey(settlement.periodKey, settlement.userId) })
  ]);
  return { settlement, user: safeUser(user), ledger: ledger || null };
}

async function generateQuarterSettlement(input, context) {
  const identity = await assertAdmin(context);
  const periodKey = validatePeriodKey(input.periodKey);
  assertClosedPeriod(periodKey);
  const { previews } = await getQuarterPreviewData(periodKey);
  const generated = [];
  const existing = [];
  for (const preview of previews.filter((item) => item.amountFen > 0)) {
    const result = await db.runTransaction(async (transaction) => {
      const idempotencyKey = quarterSettlementKey(periodKey, preview.userId);
      const current = await findOne(transaction.collection(QUARTER_SETTLEMENTS), { idempotencyKey });
      if (current) return { created: false, settlement: current };
      const settlementData = {
        idempotencyKey,
        periodKey,
        userId: preview.userId,
        identityLevel: preview.identityLevel,
        settlementLevel: preview.settlementLevel,
        teamPerformanceFen: preview.teamPerformanceFen,
        excludedDownlinePerformanceFen: preview.excludedDownlinePerformanceFen,
        finalPerformanceFen: preview.finalPerformanceFen,
        rateBps: preview.rateBps,
        amountFen: preview.amountFen,
        status: "GENERATED",
        ruleSnapshot: preview.ruleSnapshot,
        createdAt: db.serverDate(),
        settledAt: null
      };
      const settlementResult = await transaction.collection(QUARTER_SETTLEMENTS).add({ data: settlementData });
      const ledgerKey = teamRewardLedgerKey(periodKey, preview.userId);
      const ledger = await findOne(transaction.collection(LEDGERS), { idempotencyKey: ledgerKey });
      if (!ledger) {
        await transaction.collection(LEDGERS).add({ data: {
          idempotencyKey: ledgerKey,
          userId: preview.userId,
          sourceOrderId: "",
          sourceOrderNo: `${periodKey} 季度结算`,
          sourceQuarterSettlementId: settlementResult._id,
          rewardType: "TEAM_REWARD",
          amountFen: preview.amountFen,
          status: "PENDING",
          description: `${periodKey} 团队季度奖励 ${preview.rateBps / 100}%`,
          ruleSnapshot: Object.assign({ periodKey, settlementId: settlementResult._id }, preview.ruleSnapshot),
          createdAt: db.serverDate(),
          settledAt: null
        } });
      }
      await transaction.collection(AUDIT_LOGS).add({ data: auditData(identity, "GENERATE_QUARTER_SETTLEMENT", "QUARTER_SETTLEMENT", idempotencyKey, null, { periodKey, userId: preview.userId, amountFen: preview.amountFen, status: "GENERATED" }) });
      return { created: true, settlement: Object.assign({ _id: settlementResult._id }, settlementData) };
    });
    const item = result.result || result;
    (item.created ? generated : existing).push(item.settlement);
  }
  return { periodKey, generated, existing, skipped: previews.length - generated.length - existing.length };
}

async function cancelQuarterSettlement(input, context) {
  const identity = await assertAdmin(context);
  const settlementId = text(input.settlementId);
  if (!settlementId) throw business("INVALID_REQUEST", "季度结算参数无效");
  const result = await db.runTransaction(async (transaction) => {
    const settlement = await findOne(transaction.collection(QUARTER_SETTLEMENTS), { _id: settlementId });
    if (!settlement) throw business("QUARTER_SETTLEMENT_NOT_FOUND", "季度结算不存在");
    if (settlement.status !== "GENERATED") throw business("QUARTER_SETTLEMENT_NOT_CANCELLABLE", "当前季度结算不可取消");
    await transaction.collection(QUARTER_SETTLEMENTS).doc(settlement._id).update({ data: { status: "CANCELLED", updatedAt: db.serverDate() } });
    const ledger = await findOne(transaction.collection(LEDGERS), { idempotencyKey: teamRewardLedgerKey(settlement.periodKey, settlement.userId) });
    if (ledger && ledger.status === "PENDING") await transaction.collection(LEDGERS).doc(ledger._id).update({ data: { status: "CANCELLED", updatedAt: db.serverDate() } });
    await transaction.collection(AUDIT_LOGS).add({ data: auditData(identity, "CANCEL_QUARTER_SETTLEMENT", "QUARTER_SETTLEMENT", settlement.idempotencyKey, { status: settlement.status, amountFen: settlement.amountFen }, { status: "CANCELLED", amountFen: settlement.amountFen }) });
    return { _id: settlement._id, status: "CANCELLED" };
  });
  return result.result || result;
}

function normalizeRegion(input) {
  const regionLevel = String(input.regionLevel || "").trim().toUpperCase();
  const provinceCode = String(input.provinceCode || "").trim();
  const cityCode = String(input.cityCode || "").trim();
  if (!["CITY", "PROVINCE"].includes(regionLevel) || !provinceCode || (regionLevel === "CITY" && !cityCode)) {
    throw business("INVALID_REGION", "区域负责人参数无效");
  }
  return { regionLevel, provinceCode, cityCode: regionLevel === "CITY" ? cityCode : "", regionKey: regionLevel === "CITY" ? `CITY:${provinceCode}:${cityCode}` : `PROVINCE:${provinceCode}` };
}

async function assignRegionAgent(input, context) {
  const identity = await assertAdmin(context);
  const region = normalizeRegion(input);
  const userId = String(input.userId || "").trim();
  if (!userId) throw business("USER_NOT_FOUND", "负责人用户不存在");
  const userResult = await db.collection(USERS).where({ _id: userId }).limit(1).get();
  if (!userResult.data[0]) throw business("USER_NOT_FOUND", "负责人用户不存在");
  const result = await db.runTransaction(async (transaction) => {
    const currentResult = await transaction.collection(REGION_AGENTS).where({ _id: region.regionKey }).limit(1).get();
    const current = currentResult.data[0];
    if (current && current.status === "ACTIVE") throw business("REGION_ALREADY_ASSIGNED", "该区域已有有效负责人，请先停用后再任命");
    const data = Object.assign({}, region, { userId, status: "ACTIVE", updatedAt: db.serverDate() });
    const next = Object.assign({ _id: region.regionKey }, current || {}, data);
    if (current) {
      await transaction.collection(REGION_AGENTS).doc(current._id).update({ data });
    } else {
      await transaction.collection(REGION_AGENTS).add({ data: Object.assign({ _id: region.regionKey, createdAt: db.serverDate() }, data) });
    }
    await transaction.collection(AUDIT_LOGS).add({ data: auditData(identity, "CREATE_REGION_AGENT", "REGION_AGENT", region.regionKey, current ? { userId: current.userId, status: current.status } : null, { userId, status: "ACTIVE", regionLevel: region.regionLevel, provinceCode: region.provinceCode, cityCode: region.cityCode }) });
    return next;
  });
  console.log("[admin-region-agent]", JSON.stringify({ action: "assign", regionKey: region.regionKey, operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return result.result || result;
}

async function deactivateRegionAgent(input, context) {
  const identity = await assertAdmin(context);
  const region = normalizeRegion(input);
  await db.runTransaction(async (transaction) => {
    const current = await findOne(transaction.collection(REGION_AGENTS), { _id: region.regionKey, status: "ACTIVE" });
    if (!current) throw business("REGION_AGENT_NOT_FOUND", "该区域当前没有有效负责人");
    const after = { userId: current.userId, status: "INACTIVE", regionLevel: current.regionLevel, provinceCode: current.provinceCode, cityCode: current.cityCode || "" };
    await transaction.collection(REGION_AGENTS).doc(current._id).update({ data: { status: "INACTIVE", updatedAt: db.serverDate() } });
    await transaction.collection(AUDIT_LOGS).add({ data: auditData(identity, "DISABLE_REGION_AGENT", "REGION_AGENT", region.regionKey, { userId: current.userId, status: current.status, regionLevel: current.regionLevel, provinceCode: current.provinceCode, cityCode: current.cityCode || "" }, after) });
  });
  console.log("[admin-region-agent]", JSON.stringify({ action: "deactivate", regionKey: region.regionKey, operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return { regionKey: region.regionKey, status: "INACTIVE" };
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formalWallet = isFormalWalletRuntime(process.env, context);
  const formalNational = isFormalNationalPreviewRuntime(process.env, context);
  const formalWeekly = process.env.V3_FORMAL_ADMIN_RELEASE === "enabled" && isFormalOrderRuntime(process.env, context);
  if (!test && !formalWallet && !formalNational && !formalWeekly) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用奖励服务");
  try {
    const input = params(event);
    if (formalWeekly && ["financeDetail", "financeOverview", "financeMonthlyReport", "financeReceipts", "financeWalletEntries"].includes(input.action)) {
      await assertAdmin(context);
      return success(await require("./finance").readFinance(db, input));
    }
    if (formalWeekly && ["previewMonthlyWalletSettlement", "postMonthlyWalletSettlement"].includes(input.action)) {
      const identity = await assertAdmin(context);
      return success(await monthlyWalletSettlement({ db, runtimeContext: context, operator: formalWithdrawOperator(identity),
        month: input.month, kind: input.kind, post: input.action === "postMonthlyWalletSettlement", expectedDigest: input.digest }));
    }
    if ((formalWeekly || test) && ["listV3RewardSources", "getV3PromotionResults"].includes(input.action)) {
      await assertAdmin(context);
      const currentPage = page(input.page, 1);
      if (currentPage > 1000) return failure("INVALID_REQUEST", "页码超出范围");
      const read = input.action === "listV3RewardSources" ? listV3RewardSources : getV3PromotionResults;
      return success(await read(db, { ...input, page: currentPage }, formalWeekly));
    }
    if (formalWeekly && input.action === "getFormalWeeklySettlement") return success(await getFormalWeeklySettlement(input, context));
    if (formalNational) {
      if (["previewFormalNationalMonth", "prepareFormalNationalSources"].includes(input.action)) {
        await assertAdmin(context);
        const month = text(input.month);
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return failure("INVALID_REQUEST", "请选择有效的收货月份");
        const paged = input.sourcePage != null;
        if (paged && (!Number.isSafeInteger(input.sourcePage) || input.sourcePage < 1 || input.sourcePage > Number.MAX_SAFE_INTEGER / 20)) return failure("INVALID_REQUEST", "订单来源页码无效");
        const preview = await previewFormalNationalMonth({ db, month, runtimeContext: context, prepare:input.action === "prepareFormalNationalSources", includeSources: input.includeSources === true });
        if (paged && Array.isArray(preview.sources)) {
          const rows = input.memberId ? preview.sources.filter(row => row.marketMemberIds.includes(input.memberId)) : preview.sources;
          preview.sourceTotal = rows.length;
          preview.sources = rows.slice((input.sourcePage - 1) * 20, input.sourcePage * 20);
        }
        return success(preview);
      }
      if (input.action === "listRewardLedgers") {
        return success({ ...(await listRewardLedgers(input, context)), formalNationalEnabled: true });
      }
      if (input.action === "getRewardLedgerDetail") return success(await getRewardLedgerDetail(input, context));
      if (input.action === "exportRewardLedgers") return success(await exportRewardLedgers(input, context));
    }
    if ((formalWallet || formalWeekly) && (input.scope === "HISTORY" || (!formalWallet && input.scope === undefined))) {
      if (input.action === "listWithdrawRequests") return success(await listWithdrawRequests(input, context));
      if (input.action === "exportWithdrawRequests") return success(await exportWithdrawRequests(input, context));
      if (input.action === "getWithdrawRequestDetail") return success(await getWithdrawRequestDetail(input, context));
    }
    if (formalWallet) {
      if (input.scope !== "HISTORY" && (input.action === "listWithdrawRequests" || input.action === "getWithdrawRequestDetail" || input.action === "getWithdrawPayoutProof"
        || FORMAL_WITHDRAW_ACTIONS.has(input.action))) {
        return success(await handleFormalWithdraw(input, context));
      }
      return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    if (!test) return failure("INVALID_REQUEST", "不支持的请求类型");
    if (input.action === "processV3SimulatedWeek") {
      await assertAdmin(context);
      try {
        const settlementDate = text(input.settlementDate);
        const result = await runSimulatedWeek({ db, settlementDate, runtimeContext: context, maxItems: 10 });
        return success(Object.assign({ settlementDate }, result));
      } catch (error) {
        const code = String(error && error.code || "");
        if (/^(V3_[A-Z0-9_]+|WEEKLY_CUTOFF_BOUNDARY_UNDECIDED)$/.test(code)) return failure(code, "模拟周结未完成，请核对处理条件和来源");
        throw error;
      }
    }
    if (input.action === "processV3LifetimePerformance") {
      await assertAdmin(context);
      try {
        return success(await recordV3LifetimePerformance({ db, eventId: text(input.eventId), runtimeContext: context }));
      } catch (error) {
        const messages = { V3_L_SOURCE_INVALID: "收货业绩来源异常", V3_L_SOURCE_INCONSISTENT: "业绩来源记录不一致",
          V3_L_ELIGIBILITY_UNCONFIRMED: "商品业绩资格或金额尚未确认", V3_L_MEMBER_INVALID: "会员业绩身份凭证异常", V3_L_AMOUNT_OVERFLOW: "累计业绩超出安全范围" };
        if (messages[error.code]) return failure(error.code, messages[error.code]);
        throw error;
      }
    }
    if (input.action === "previewV3NationalSales") {
      await assertAdmin(context);
      try { return success(await previewNationalSales({ db, month: text(input.month), runtimeContext: context })); }
      catch (error) {
        if (/^V3_[A-Z0-9_]+$/.test(String(error && error.code || ""))) return failure(error.code, "全国销售来源预览未就绪，请核对月份、来源及月度屏障");
        throw error;
      }
    }
    if (input.action === "previewV3NationalSimulation") {
      await assertAdmin(context);
      try { return success(await previewSimulatedNationalMonth({ db, month: text(input.month), runtimeContext: context, includeSources: input.includeSources === true })); }
      catch (error) {
        if (/^(V3_[A-Z0-9_]+|WEEKLY_CUTOFF_BOUNDARY_UNDECIDED)$/.test(String(error && error.code || ""))) {
          return failure(error.code, "全国分红模拟预览未就绪，请核对月份、来源及月度屏障");
        }
        throw error;
      }
    }
    if (input.action === "postV3NationalSimulation" || input.action === "getV3NationalSimulation") {
      await assertAdmin(context);
      try {
        const month = text(input.month);
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return failure("V3_N_MONTH_INVALID", "请选择有效月份");
        if (input.action === "postV3NationalSimulation") return success(await postSimulatedNationalMonth({ db, month, runtimeContext: context }));
        const records = await db.collection("v3SimulatedNationalRuns").where({ _id: `V3_SIM_NATIONAL:${month}` }).limit(1).get();
        const record = records.data[0];
        if (record && !validSimulatedNationalRun(record, month)) return failure("V3_N_POST_INCONSISTENT", "全国分红模拟记录异常");
        return success({ result: record ? record.result : null });
      } catch (error) {
        if (/^V3_[A-Z0-9_]+$/.test(String(error && error.code || ""))) return failure(error.code, "全国分红模拟记录未就绪，请核对来源和月份屏障");
        throw error;
      }
    }
    if (input.action === "listV3SimulatedDirectRewards") return success(await listV3SimulatedDirectRewards(input, context));
    if (input.action === "listV3SimulatedTeamRewards") return success(await listV3SimulatedTeamRewards(input, context));
    if (input.action === "listV3SimulatedWeeklyPosted") return success(await listV3SimulatedWeeklyPosted(input, context));
    if (input.action === "previewV3SimulatedPeer") {
      await assertAdmin(context);
      try { return success(await previewSimulatedPeer({ db, postedId: text(input.postedId), runtimeContext: context })); }
      catch (error) {
        if (/^V3_[A-Z0-9_]+$/.test(String(error && error.code || ""))) return failure(error.code, "模拟平级奖预览未就绪，请核对来源、等级及授级时间");
        throw error;
      }
    }
    if (input.action === "postV3SimulatedPeer") {
      await assertAdmin(context);
      try { return success(await postSimulatedPeer({ db, postedId: text(input.postedId), runtimeContext: context })); }
      catch (error) {
        if (/^V3_[A-Z0-9_]+$/.test(String(error && error.code || ""))) return failure(error.code, "模拟平级奖处理未完成，请核对来源、等级及授级时间");
        throw error;
      }
    }
    if (input.action === "processV3SimulatedDirect") {
      await assertAdmin(context);
      try {
        return success(await createSimulatedDirectReward({ db, eventId: text(input.eventId), runtimeContext: context }));
      } catch (error) {
        const messages = {
          V3_DIRECT_SOURCE_INVALID: "收货来源无效或不属于V3",
          V3_DIRECT_ELIGIBILITY_UNCONFIRMED: "订单计奖资格或金额尚未确认",
          V3_DIRECT_SOURCE_INCONSISTENT: "模拟奖励来源记录不一致",
          V3_DIRECT_BENEFICIARY_INVALID: "推荐人V3身份凭证异常",
          WEEKLY_CUTOFF_BOUNDARY_UNDECIDED: "订单处于待确认的周结截止时点"
        };
        if (messages[error.code]) return failure(error.code, messages[error.code]);
        throw error;
      }
    }
    if (input.action === "repairRewardsForOrder") return success(await repairRewardsForOrder(input, context));
    if (input.action === "retryIncompleteOrderRewards") return success(await retryIncompleteOrderRewards(input, context));
    if (input.action === "listRewardLedgers") return success(await listRewardLedgers(input, context));
    if (input.action === "exportRewardLedgers") return success(await exportRewardLedgers(input, context));
    if (input.action === "exportWalletRecords") return success(await exportWalletRecords(input, context));
    if (input.action === "exportWithdrawRequests") return success(await exportWithdrawRequests(input, context));
    if (input.action === "getBusinessAuditTrail") return success(await getBusinessAuditTrail(input, context));
    if (input.action === "getRewardLedgerDetail") return success(await getRewardLedgerDetail(input, context));
    if (input.action === "settleRewardLedger") return success(await settleLedger(input, context));
    if (input.action === "listWallets") return success(await listWallets(input, context));
    if (input.action === "getWalletDetail") return success(await getWalletDetail(input, context));
    if (input.action === "adjustWallet") return success(await adjustUserWallet(input, context));
    if (input.action === "listWithdrawRequests") return success(await listWithdrawRequests(input, context));
    if (input.action === "getWithdrawRequestDetail") return success(await getWithdrawRequestDetail(input, context));
    if (FORMAL_WITHDRAW_ACTIONS.has(input.action)) {
      return failure("WITHDRAW_SOURCE_UNVERIFIED", "历史结算申请仅供查询，V3提现尚未开放");
    }
    if (input.action === "listRegionAgents") return success(await listRegionAgents(input, context));
    if (input.action === "listQuarterSettlementPeriods") return success(await listQuarterSettlementPeriods(input, context));
    if (input.action === "previewQuarterSettlement") return success(await previewQuarterSettlement(input, context));
    if (input.action === "listQuarterSettlements") return success(await listQuarterSettlements(input, context));
    if (input.action === "getQuarterSettlementDetail") return success(await getQuarterSettlementDetail(input, context));
    if (input.action === "generateQuarterSettlement") return failure("LEGACY_REWARD_DISABLED", "旧季度奖励已停用");
    if (input.action === "cancelQuarterSettlement") return failure("LEGACY_REWARD_DISABLED", "旧季度结算仅供查询");
    if (["assignRegionAgent", "deactivateRegionAgent"].includes(input.action)) {
      await assertAdmin(context);
      return failure("LEGACY_REGION_READ_ONLY", "历史区域负责人仅供查询");
    }
    if (input.action === "listReplacementRecords") return success(await listReplacementRecords(input, context));
    if (input.action === "getReplacementRecordDetail") return success(await getReplacementRecordDetail(input, context));
    if (input.action === "approveReplacementRecord") return success(await approveReplacementRecord(input, context));
    if (input.action === "rejectReplacementRecord") return success(await rejectReplacementRecord(input, context));
    return failure("INVALID_REQUEST", "不支持的请求类型");
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    if (formalWeekly && ["previewMonthlyWalletSettlement", "postMonthlyWalletSettlement"].includes(params(event).action)) {
      const messages = {
        V3_MONTH_NOT_ENDED: "该自然月尚未结束，月末封账后才能核对结算。",
        V3_MONTH_NOT_CLOSED: "该月份尚未完成收货封账，暂不能生成结算单。",
        V3_MONTH_SOURCES_BLOCKED: "本期有待核对来源，请重新查看月结明细。",
        V3_MONTH_SNAPSHOT_CHANGED: "月结来源已变化，请核对原账期及已入账记录。",
        V3_MONTH_APPROVAL_REQUIRED: "本次确认与可执行的结算单不符，请重新核对明细。",
        V3_MONTH_CREDIT_CONFLICT: "结算凭据与钱包记录不一致，请核对原始来源。"
      };
      if (Object.hasOwn(messages, error.code)) return failure(error.code, messages[error.code]);
    }
    const transactionCode = normalizeTransactionErrorCode(error);
    if (transactionCode) return failure(transactionCode, "数据库事务繁忙，请稍后重试");
    if (formalNational && /^V3_(FORMAL_N|FORMAL_MONTH|GRADE|MARKET|N_MONTH|N_AMOUNT|N_LEVEL)/.test(error?.code || "")) {
      return failure(error.code, "正式全国双池预览暂不可用，请核对月度关账、等级和订单来源");
    }
    if (formalWallet || formalNational || formalWeekly) console.error("adminRewardApi formal request failed");
    else console.error("adminRewardApi failed", error && error.message);
    return failure("INTERNAL_ERROR", "奖励服务暂时不可用，请稍后重试");
  }
};
