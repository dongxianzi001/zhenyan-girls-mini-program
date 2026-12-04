// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { AGENT_LEVEL, LEVEL_RANK, DEFAULT_AGENT_QUALIFICATION_RULES, normalizeLevel, getNextLevel, getPeriodKey, getSettlementLevel } = require("./agent-level");
const { getPerformanceConfig } = require("./product-model");
const { runTransactionWithRetry } = require("./transaction-retry");

const USERS = "users";
const ORDERS = "orders";
const SETTINGS = "systemSettings";
const PERFORMANCE = "performanceRecords";
const PROFILES = "agentProfiles";
const LEVEL_RECORDS = "agentLevelRecords";
const QUARTERLY = "quarterlyPerformance";
const MAX_ANCESTOR_DEPTH = 100;
const PERFORMANCE_TRANSACTION_MAX_ATTEMPTS = 5;

function asNumber(value) { return Number.isInteger(Number(value)) ? Number(value) : 0; }
function getTime(value) { const time = (value instanceof Date ? value : new Date(value)).getTime(); return Number.isNaN(time) ? 0 : time; }
async function findOne(collection, query) { const result = await collection.where(query).limit(1).get(); return result.data[0] || null; }
function identityUpgradeError(code) { const error = new Error(code); error.code = code; return error; }

function inactiveUpgradeResult(user, profile) {
  return {
    userId: user._id,
    participantStatus: "INACTIVE",
    identityLevel: normalizeLevel(profile && profile.identityLevel || user.identityLevel),
    settlementLevel: normalizeLevel(profile && profile.settlementLevel || user.settlementLevel),
    upgraded: false,
    reason: "PARTICIPANT_INACTIVE",
    levelRecordId: ""
  };
}

function mergeRules(value) {
  const source = value && typeof value === "object" ? value : {};
  return {
    memberToDistrict: Object.assign({}, DEFAULT_AGENT_QUALIFICATION_RULES.memberToDistrict, source.memberToDistrict || {}),
    districtToCity: Object.assign({}, DEFAULT_AGENT_QUALIFICATION_RULES.districtToCity, source.districtToCity || {}),
    cityToProvince: Object.assign({}, DEFAULT_AGENT_QUALIFICATION_RULES.cityToProvince, source.cityToProvince || {}),
    quarterlySettlement: Object.assign({}, DEFAULT_AGENT_QUALIFICATION_RULES.quarterlySettlement, source.quarterlySettlement || {})
  };
}

async function getQualificationRules(db) {
  const setting = await findOne(db.collection(SETTINGS), { key: "agentQualificationRules" });
  return mergeRules(setting && setting.value);
}

function defaultProfile(userId, periodKey) {
  return {
    userId,
    identityLevel: AGENT_LEVEL.MEMBER,
    identityLevelSince: null,
    settlementLevel: AGENT_LEVEL.MEMBER,
    currentPeriodKey: periodKey,
    cumulativePersonalPerformanceFen: 0,
    cumulativeDownlinePerformanceFen: 0,
    cumulativeDirectValidOrderCount: 0,
    cumulativeUpgradePersonalPerformanceFen: 0,
    cumulativeUpgradeDownlinePerformanceFen: 0,
    cumulativeUpgradeDirectValidOrderCount: 0,
    cumulativeUpgradeQualifiedDirectMemberCount: 0,
    directCityAgentCount: 0
  };
}

function upgradeMetric(profile, key, legacyKey) {
  return profile && profile[key] !== undefined ? asNumber(profile[key]) : asNumber(profile && profile[legacyKey]);
}

async function ensureProfile(transaction, db, userId, periodKey) {
  const existing = await findOne(transaction.collection(PROFILES), { userId });
  if (existing) return existing;
  const profile = defaultProfile(userId, periodKey);
  const addResult = await transaction.collection(PROFILES).add({ data: Object.assign({}, profile, { createdAt: db.serverDate(), updatedAt: db.serverDate() }) });
  return Object.assign({ _id: addResult._id }, profile);
}

async function ensureQuarterly(transaction, db, userId, periodKey, identityLevel) {
  const existing = await findOne(transaction.collection(QUARTERLY), { userId, periodKey });
  if (existing) return existing;
  const item = { userId, periodKey, personalPerformanceFen: 0, downlinePerformanceFen: 0, teamPerformanceFen: 0, directValidOrderCount: 0, identityLevelSnapshot: identityLevel, settlementLevel: AGENT_LEVEL.MEMBER };
  const addResult = await transaction.collection(QUARTERLY).add({ data: Object.assign({}, item, { updatedAt: db.serverDate() }) });
  return Object.assign({ _id: addResult._id }, item);
}

async function getAncestors(transaction, buyer) {
  const ancestors = [];
  const visited = new Set([buyer._id]);
  let currentId = buyer.referrerUserId;
  while (currentId && ancestors.length < MAX_ANCESTOR_DEPTH && !visited.has(currentId)) {
    const user = await findOne(transaction.collection(USERS), { _id: currentId });
    if (!user) break;
    ancestors.push(user._id);
    visited.add(user._id);
    currentId = user.referrerUserId;
  }
  return ancestors;
}

async function getDirectCityAgentCount(transaction, userId) {
  const directUsers = [];
  let skip = 0;
  while (true) {
    const result = await transaction.collection(USERS).where({ referrerUserId: userId }).skip(skip).limit(100).get();
    directUsers.push.apply(directUsers, result.data);
    if (result.data.length < 100) break;
    skip += result.data.length;
  }
  let count = 0;
  for (const user of directUsers) {
    if (user.participantStatus === "INACTIVE") continue;
    const profile = await findOne(transaction.collection(PROFILES), { userId: user._id });
    if (profile && LEVEL_RANK[normalizeLevel(profile.identityLevel)] >= LEVEL_RANK[AGENT_LEVEL.CITY]
      && profile.autoQualifiedCity !== false
      && (profile.levelSource !== "MANUAL_ADMIN" || profile.autoQualifiedCity === true)) count += 1;
  }
  return count;
}

async function findAllPaged(collection, query) {
  const rows = [];
  let skip = 0;
  while (true) {
    const result = await collection.where(query).skip(skip).limit(100).get();
    rows.push.apply(rows, result.data);
    if (result.data.length < 100) return rows;
    skip += result.data.length;
  }
}

async function getQualifiedDirectMemberCount(transaction, userId) {
  const [directUsers, directPerformance] = await Promise.all([
    findAllPaged(transaction.collection(USERS), { referrerUserId: userId }),
    findAllPaged(transaction.collection(PERFORMANCE), { directReferrerUserId: userId })
  ]);
  const activeDirectUserIds = new Set(directUsers
    .filter((item) => item.participantStatus === "ACTIVE")
    .map((item) => item._id));
  const qualifiedUserIds = new Set();
  directPerformance.forEach((item) => {
    if (activeDirectUserIds.has(item.buyerUserId)
      && item.performanceConfigSnapshot
      && item.performanceConfigSnapshot.agentUpgradeEligible === true) {
      qualifiedUserIds.add(item.buyerUserId);
    }
  });
  return qualifiedUserIds.size;
}

function getUpgradeReason(level, profile, rules) {
  if (level === AGENT_LEVEL.DISTRICT) {
    const qualifiedDirectMemberCount = asNumber(profile.cumulativeUpgradeQualifiedDirectMemberCount);
    const downlinePerformanceFen = upgradeMetric(profile, "cumulativeUpgradeDownlinePerformanceFen", "cumulativeDownlinePerformanceFen");
    const directMet = qualifiedDirectMemberCount >= rules.memberToDistrict.directValidOrderCount;
    return directMet ? { reasonType: "QUALIFIED_DIRECT_MEMBER_COUNT", reasonSnapshot: { qualifiedDirectMemberCount } } : { reasonType: "TEAM_PERFORMANCE", reasonSnapshot: { downlinePerformanceFen } };
  }
  if (level === AGENT_LEVEL.CITY) return { reasonType: "TEAM_PERFORMANCE", reasonSnapshot: { downlinePerformanceFen: upgradeMetric(profile, "cumulativeUpgradeDownlinePerformanceFen", "cumulativeDownlinePerformanceFen") } };
  return { reasonType: "DIRECT_CITY_AGENT_COUNT", reasonSnapshot: { directCityAgentCount: profile.directCityAgentCount } };
}

function canUpgrade(nextLevel, profile, rules) {
  const qualifiedDirectMemberCount = asNumber(profile.cumulativeUpgradeQualifiedDirectMemberCount);
  const downlinePerformanceFen = upgradeMetric(profile, "cumulativeUpgradeDownlinePerformanceFen", "cumulativeDownlinePerformanceFen");
  if (nextLevel === AGENT_LEVEL.DISTRICT) return qualifiedDirectMemberCount >= rules.memberToDistrict.directValidOrderCount || downlinePerformanceFen >= rules.memberToDistrict.cumulativeTeamPerformanceFen;
  if (nextLevel === AGENT_LEVEL.CITY) return downlinePerformanceFen >= rules.districtToCity.cumulativeTeamPerformanceFen;
  if (nextLevel === AGENT_LEVEL.PROVINCE) return profile.directCityAgentCount >= rules.cityToProvince.directCityAgentCount;
  return false;
}

async function evaluateIdentityUpgradeInTransaction(transaction, db, userId, periodKey, rules) {
  const user = await findOne(transaction.collection(USERS), { _id: userId });
  if (!user) throw identityUpgradeError("IDENTITY_UPGRADE_USER_NOT_FOUND");
  if (user.participantStatus === "INACTIVE") return { user, profile: null, skippedInactive: true, upgraded: false, outcomeReason: "PARTICIPANT_INACTIVE" };
  let profile = await ensureProfile(transaction, db, userId, periodKey);
  const [directCityAgentCount, qualifiedDirectMemberCount] = await Promise.all([
    getDirectCityAgentCount(transaction, userId),
    getQualifiedDirectMemberCount(transaction, userId)
  ]);
  const metricsChanged = profile.directCityAgentCount === undefined
    || profile.cumulativeUpgradeQualifiedDirectMemberCount === undefined
    || asNumber(profile.directCityAgentCount) !== directCityAgentCount
    || asNumber(profile.cumulativeUpgradeQualifiedDirectMemberCount) !== qualifiedDirectMemberCount;
  profile.directCityAgentCount = directCityAgentCount;
  profile.cumulativeUpgradeQualifiedDirectMemberCount = qualifiedDirectMemberCount;
  if (metricsChanged) {
    await transaction.collection(PROFILES).doc(profile._id).update({ data: {
      directCityAgentCount,
      cumulativeUpgradeQualifiedDirectMemberCount: qualifiedDirectMemberCount,
      updatedAt: db.serverDate()
    } });
  }
  const cityNaturallyQualified = upgradeMetric(profile, "cumulativeUpgradeDownlinePerformanceFen", "cumulativeDownlinePerformanceFen")
    >= rules.districtToCity.cumulativeTeamPerformanceFen;
  if (profile.autoQualifiedCity === false && cityNaturallyQualified) {
    profile.autoQualifiedCity = true;
    await transaction.collection(PROFILES).doc(profile._id).update({ data: {
      autoQualifiedCity: true,
      autoQualifiedCityAt: db.serverDate(),
      updatedAt: db.serverDate()
    } });
  }
  const nextLevel = getNextLevel(profile.identityLevel);
  if (!nextLevel) return { user, profile, upgraded: false, outcomeReason: "ALREADY_HIGHEST_LEVEL" };
  if (!canUpgrade(nextLevel, profile, rules)) return { user, profile, upgraded: false, outcomeReason: "REQUIREMENTS_NOT_MET" };
  const reason = getUpgradeReason(nextLevel, profile, rules);
  const fromLevel = profile.identityLevel;
  profile.identityLevel = nextLevel;
  profile.identityLevelSince = new Date();
  await transaction.collection(PROFILES).doc(profile._id).update({ data: {
    identityLevel: nextLevel,
    identityLevelSince: db.serverDate(),
    levelSource: "AUTO",
    ...(nextLevel === AGENT_LEVEL.CITY ? { autoQualifiedCity: true, autoQualifiedCityAt: db.serverDate() } : {}),
    updatedAt: db.serverDate()
  } });
  await transaction.collection(USERS).doc(userId).update({ data: { identityLevel: nextLevel, identityLevelSince: db.serverDate(), updatedAt: db.serverDate() } });
  const levelRecord = await transaction.collection(LEVEL_RECORDS).add({ data: Object.assign({ userId, fromLevel, toLevel: nextLevel, source: "AUTO", effectiveAt: db.serverDate(), createdAt: db.serverDate() }, reason) });
  return { user, profile, upgraded: true, levelRecordId: levelRecord._id, fromLevel, toLevel: nextLevel, reason, outcomeReason: "UPGRADED" };
}

async function updateSettlementInTransaction(transaction, db, userId, periodKey, rules) {
  const profile = await ensureProfile(transaction, db, userId, periodKey);
  const quarterly = await ensureQuarterly(transaction, db, userId, periodKey, profile.identityLevel);
  const settlementLevel = getSettlementLevel(profile.identityLevel, quarterly.downlinePerformanceFen, rules);
  if (profile.settlementLevel !== settlementLevel || profile.currentPeriodKey !== periodKey) {
    await transaction.collection(PROFILES).doc(profile._id).update({ data: { settlementLevel, currentPeriodKey: periodKey, updatedAt: db.serverDate() } });
  }
  if (quarterly.identityLevelSnapshot !== profile.identityLevel || quarterly.settlementLevel !== settlementLevel) {
    await transaction.collection(QUARTERLY).doc(quarterly._id).update({ data: { identityLevelSnapshot: profile.identityLevel, settlementLevel, updatedAt: db.serverDate() } });
  }
  return settlementLevel;
}

async function recordPerformanceIfNeeded({ db, order, transaction: providedTransaction, rules: providedRules, transactionRetryOptions }) {
  const performanceConfig = getPerformanceConfig(order && order.performanceConfigSnapshot, order && order.rewardConfigSnapshot, order && order.productType);
  if (!performanceConfig.teamPerformanceEligible) {
    return { recorded: false, notEligible: true };
  }
  if (!order || order.status !== "RECEIVED") throw new Error("ORDER_NOT_RECEIVED");
  const amount = asNumber(order.payAmountFen);
  const completedAt = order.receivedAt || new Date();
  const periodKey = getPeriodKey(completedAt);
  const rules = providedRules || await getQualificationRules(db);
  const execute = async (transaction) => {
    const existing = await findOne(transaction.collection(PERFORMANCE), { orderId: order._id });
    if (existing) return { alreadyExists: true, recordId: existing._id };
    const buyer = await findOne(transaction.collection(USERS), { openid: order.openid });
    if (!buyer) throw new Error("BUYER_NOT_FOUND");
    const ancestorUserIds = await getAncestors(transaction, buyer);
    const addResult = await transaction.collection(PERFORMANCE).add({ data: {
      orderId: order._id, orderNo: order.orderNo || "", buyerUserId: buyer._id,
      goodsAmountFen: asNumber(order.goodsAmountFen), payAmountFen: amount, performanceFen: amount,
      completedAt, directReferrerUserId: ancestorUserIds[0] || "", ancestorUserIds,
      periodKey, performanceType: "ORDER_COMPLETED", productTypeSummary: [], performanceConfigSnapshot: performanceConfig, createdAt: db.serverDate()
    } });
    const impacted = [{ userId: buyer._id, ancestorIndex: -1 }].concat(ancestorUserIds.map((userId, ancestorIndex) => ({ userId, ancestorIndex })));
    for (let index = 0; index < impacted.length; index += 1) {
      const userId = impacted[index].userId;
      const participant = await findOne(transaction.collection(USERS), { _id: userId });
      if (participant && participant.participantStatus === "INACTIVE") continue;
      const profile = await ensureProfile(transaction, db, userId, periodKey);
      const quarterly = await ensureQuarterly(transaction, db, userId, periodKey, profile.identityLevel);
      const personalDelta = index === 0 ? amount : 0;
      const downlineDelta = index === 0 ? 0 : amount;
      const upgradePersonalDelta = performanceConfig.agentUpgradeEligible ? personalDelta : 0;
      const upgradeDownlineDelta = performanceConfig.agentUpgradeEligible ? downlineDelta : 0;
      const directOrderDelta = performanceConfig.agentUpgradeEligible && impacted[index].ancestorIndex === 0 ? 1 : 0;
      const nextPersonal = asNumber(profile.cumulativePersonalPerformanceFen) + personalDelta;
      const nextDownline = asNumber(profile.cumulativeDownlinePerformanceFen) + downlineDelta;
      const nextDirect = asNumber(profile.cumulativeDirectValidOrderCount) + directOrderDelta;
      const nextUpgradePersonal = upgradeMetric(profile, "cumulativeUpgradePersonalPerformanceFen", "cumulativePersonalPerformanceFen") + upgradePersonalDelta;
      const nextUpgradeDownline = upgradeMetric(profile, "cumulativeUpgradeDownlinePerformanceFen", "cumulativeDownlinePerformanceFen") + upgradeDownlineDelta;
      const nextUpgradeDirect = upgradeMetric(profile, "cumulativeUpgradeDirectValidOrderCount", "cumulativeDirectValidOrderCount") + directOrderDelta;
      await transaction.collection(PROFILES).doc(profile._id).update({ data: {
        cumulativePersonalPerformanceFen: nextPersonal,
        cumulativeDownlinePerformanceFen: nextDownline,
        cumulativeDirectValidOrderCount: nextDirect,
        cumulativeUpgradePersonalPerformanceFen: nextUpgradePersonal,
        cumulativeUpgradeDownlinePerformanceFen: nextUpgradeDownline,
        cumulativeUpgradeDirectValidOrderCount: nextUpgradeDirect,
        updatedAt: db.serverDate()
      } });
      await transaction.collection(QUARTERLY).doc(quarterly._id).update({ data: {
        personalPerformanceFen: asNumber(quarterly.personalPerformanceFen) + personalDelta,
        downlinePerformanceFen: asNumber(quarterly.downlinePerformanceFen) + downlineDelta,
        teamPerformanceFen: asNumber(quarterly.teamPerformanceFen) + personalDelta + downlineDelta,
        directValidOrderCount: asNumber(quarterly.directValidOrderCount) + directOrderDelta,
        updatedAt: db.serverDate()
      } });
    }
    const activeImpactedUserIds = [];
    for (const item of impacted) {
      const participant = await findOne(transaction.collection(USERS), { _id: item.userId });
      if (!participant || participant.participantStatus !== "INACTIVE") activeImpactedUserIds.push(item.userId);
    }
    if (performanceConfig.agentUpgradeEligible) {
      for (const userId of activeImpactedUserIds) await evaluateIdentityUpgradeInTransaction(transaction, db, userId, periodKey, rules);
    }
    for (const userId of activeImpactedUserIds) await updateSettlementInTransaction(transaction, db, userId, periodKey, rules);
    return { alreadyExists: false, recordId: addResult._id, buyerUserId: buyer._id, ancestorUserIds, periodKey };
  };
  if (providedTransaction) return execute(providedTransaction);
  const retryOptions = Object.assign({ maxAttempts: PERFORMANCE_TRANSACTION_MAX_ATTEMPTS }, transactionRetryOptions || {}, { step: "record-performance" });
  const transactionResult = await runTransactionWithRetry(db, execute, retryOptions);
  return transactionResult.result || transactionResult;
}

async function evaluateIdentityUpgrade({ db, userId }) {
  const user = await findOne(db.collection(USERS), { _id: userId });
  if (!user) throw identityUpgradeError("IDENTITY_UPGRADE_USER_NOT_FOUND");
  if (user.participantStatus === "INACTIVE") {
    const profile = await findOne(db.collection(PROFILES), { userId });
    return inactiveUpgradeResult(user, profile);
  }
  const periodKey = getPeriodKey(new Date());
  const rules = await getQualificationRules(db);
  const transactionResult = await db.runTransaction(async (transaction) => {
    const evaluation = await evaluateIdentityUpgradeInTransaction(transaction, db, userId, periodKey, rules);
    if (evaluation.skippedInactive) {
      const profile = await findOne(transaction.collection(PROFILES), { userId });
      return inactiveUpgradeResult(evaluation.user, profile);
    }
    if (!evaluation.profile) throw identityUpgradeError("IDENTITY_UPGRADE_PROFILE_NOT_AVAILABLE");
    const settlementLevel = await updateSettlementInTransaction(transaction, db, userId, periodKey, rules);
    return {
      userId,
      participantStatus: evaluation.user.participantStatus || "ACTIVE",
      identityLevel: normalizeLevel(evaluation.profile.identityLevel),
      settlementLevel,
      upgraded: evaluation.upgraded === true,
      reason: evaluation.outcomeReason,
      levelRecordId: evaluation.levelRecordId || "",
      fromLevel: evaluation.fromLevel || "",
      toLevel: evaluation.toLevel || ""
    };
  });
  const result = transactionResult && typeof transactionResult === "object" && Object.prototype.hasOwnProperty.call(transactionResult, "result")
    ? transactionResult.result
    : transactionResult;
  if (!result || typeof result !== "object") throw identityUpgradeError("IDENTITY_UPGRADE_TRANSACTION_RESULT_MISSING");
  return result;
}

module.exports = { AGENT_LEVEL, LEVEL_RANK, DEFAULT_AGENT_QUALIFICATION_RULES, PERFORMANCE_TRANSACTION_MAX_ATTEMPTS, getAncestors, getQualificationRules, getPeriodKey, getSettlementLevel, getQualifiedDirectMemberCount, recordPerformanceIfNeeded, evaluateIdentityUpgrade };
