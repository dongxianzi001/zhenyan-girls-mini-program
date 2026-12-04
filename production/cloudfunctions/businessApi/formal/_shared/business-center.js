// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { AGENT_LEVEL, LEVEL_RANK, DEFAULT_AGENT_QUALIFICATION_RULES, normalizeLevel, getPeriodKey } = require("./agent-level");

const REWARD_TYPES = Object.freeze([
  "DIRECT_REWARD",
  "CITY_UMBRELLA_REWARD",
  "PROVINCE_UMBRELLA_REWARD",
  "TEAM_REWARD"
]);

const SETTLEMENT_LEVELS = [AGENT_LEVEL.MEMBER, AGENT_LEVEL.DISTRICT, AGENT_LEVEL.CITY, AGENT_LEVEL.PROVINCE];

function asNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : 0;
}

function maskPhone(value) {
  const phone = String(value || "").replace(/\s+/g, "");
  if (phone.length < 7) return phone ? phone.slice(0, 2) + "***" : "";
  return phone.slice(0, 3) + "****" + phone.slice(-4);
}

function maskNickname(value) {
  const nickname = String(value || "微信用户").trim() || "微信用户";
  return nickname.length <= 1 ? nickname + "*" : nickname.slice(0, 1) + "**";
}

function mergeQualificationRules(value) {
  const source = value && typeof value === "object" ? value : {};
  return {
    memberToDistrict: Object.assign({}, DEFAULT_AGENT_QUALIFICATION_RULES.memberToDistrict, source.memberToDistrict || {}),
    districtToCity: Object.assign({}, DEFAULT_AGENT_QUALIFICATION_RULES.districtToCity, source.districtToCity || {}),
    cityToProvince: Object.assign({}, DEFAULT_AGENT_QUALIFICATION_RULES.cityToProvince, source.cityToProvince || {}),
    quarterlySettlement: Object.assign({}, DEFAULT_AGENT_QUALIFICATION_RULES.quarterlySettlement, source.quarterlySettlement || {})
  };
}

function getQuarterProgress(profile, quarterly, rules) {
  const currentProfile = profile || {};
  const currentQuarter = quarterly || {};
  const normalizedRules = mergeQualificationRules(rules);
  const identityLevel = normalizeLevel(currentProfile.identityLevel);
  const settlementLevel = normalizeLevel(currentQuarter.settlementLevel || currentProfile.settlementLevel);
  const performanceFen = asNumber(currentQuarter.downlinePerformanceFen);
  const thresholds = normalizedRules.quarterlySettlement;
  const targets = [
    { level: AGENT_LEVEL.DISTRICT, thresholdFen: asNumber(thresholds.districtTeamPerformanceFen), rateBps: 300 },
    { level: AGENT_LEVEL.CITY, thresholdFen: asNumber(thresholds.cityTeamPerformanceFen), rateBps: 500 },
    { level: AGENT_LEVEL.PROVINCE, thresholdFen: asNumber(thresholds.provinceTeamPerformanceFen), rateBps: 800 }
  ];
  const currentRank = LEVEL_RANK[settlementLevel];
  const next = targets.find((item) => LEVEL_RANK[item.level] > currentRank) || null;
  const highestReached = settlementLevel === AGENT_LEVEL.PROVINCE;
  const percent = next && next.thresholdFen > 0
    ? Math.min(100, Math.floor(performanceFen * 100 / next.thresholdFen))
    : 100;
  return {
    periodKey: currentQuarter.periodKey || getPeriodKey(new Date()),
    identityLevel,
    settlementLevel,
    performanceFen,
    teamPerformanceFen: asNumber(currentQuarter.teamPerformanceFen),
    nextLevel: next ? next.level : "",
    nextThresholdFen: next ? next.thresholdFen : 0,
    remainingFen: next ? Math.max(0, next.thresholdFen - performanceFen) : 0,
    completionPercent: percent,
    highestReached,
    identityCapReached: LEVEL_RANK[settlementLevel] >= LEVEL_RANK[identityLevel],
    targets
  };
}

function getPermanentGrowth(profile, rules) {
  const current = profile || {};
  const normalizedRules = mergeQualificationRules(rules);
  const identityLevel = normalizeLevel(current.identityLevel);
  if (identityLevel === AGENT_LEVEL.MEMBER) {
    const memberTarget = asNumber(normalizedRules.memberToDistrict.directValidOrderCount);
    const performanceTarget = asNumber(normalizedRules.memberToDistrict.cumulativeTeamPerformanceFen);
    const memberValue = asNumber(current.cumulativeUpgradeQualifiedDirectMemberCount);
    const orderValue = asNumber(current.cumulativeUpgradeDirectValidOrderCount !== undefined ? current.cumulativeUpgradeDirectValidOrderCount : current.cumulativeDirectValidOrderCount);
    const performanceValue = asNumber(current.cumulativeUpgradeDownlinePerformanceFen !== undefined ? current.cumulativeUpgradeDownlinePerformanceFen : current.cumulativeDownlinePerformanceFen);
    return { identityLevel, nextLevel: AGENT_LEVEL.DISTRICT, completed: false, logic: "OR", directEligibleOrderCount: orderValue, metrics: [
      { key: "QUALIFIED_DIRECT_MEMBER", value: memberValue, target: memberTarget, unit: "人", percent: memberTarget ? Math.min(100, Math.floor(memberValue * 100 / memberTarget)) : 0 },
      { key: "TEAM_PERFORMANCE", value: performanceValue, target: performanceTarget, unit: "FEN", percent: performanceTarget ? Math.min(100, Math.floor(performanceValue * 100 / performanceTarget)) : 0 }
    ] };
  }
  if (identityLevel === AGENT_LEVEL.DISTRICT) {
    const target = asNumber(normalizedRules.districtToCity.cumulativeTeamPerformanceFen);
    const value = asNumber(current.cumulativeUpgradeDownlinePerformanceFen !== undefined ? current.cumulativeUpgradeDownlinePerformanceFen : current.cumulativeDownlinePerformanceFen);
    return { identityLevel, nextLevel: AGENT_LEVEL.CITY, completed: false, logic: "AND", metrics: [{ key: "TEAM_PERFORMANCE", value, target, unit: "FEN", percent: target ? Math.min(100, Math.floor(value * 100 / target)) : 0 }] };
  }
  if (identityLevel === AGENT_LEVEL.CITY) {
    const target = asNumber(normalizedRules.cityToProvince.directCityAgentCount);
    const value = asNumber(current.directCityAgentCount);
    return { identityLevel, nextLevel: AGENT_LEVEL.PROVINCE, completed: false, logic: "AND", metrics: [{ key: "DIRECT_CITY", value, target, unit: "人", percent: target ? Math.min(100, Math.floor(value * 100 / target)) : 0 }] };
  }
  return { identityLevel, nextLevel: "", completed: true, logic: "", metrics: [] };
}

function rewardCategoryVisible(rewardType, identityLevel, amountFen) {
  if (asNumber(amountFen) !== 0) return true;
  const level = normalizeLevel(identityLevel);
  if (rewardType === "DIRECT_REWARD") return true;
  if (rewardType === "CITY_UMBRELLA_REWARD") return level === AGENT_LEVEL.CITY;
  if (rewardType === "PROVINCE_UMBRELLA_REWARD") return level === AGENT_LEVEL.PROVINCE;
  if (rewardType === "TEAM_REWARD") return LEVEL_RANK[level] >= LEVEL_RANK[AGENT_LEVEL.DISTRICT];
  return false;
}

function buildRewardSummary(rows, identityLevel) {
  const values = {};
  let pendingAmountFen = 0;
  let settledAmountFen = 0;
  (rows || []).forEach((row) => {
    const key = row && row._id || {};
    const rewardType = String(key.rewardType || row.rewardType || "");
    const status = String(key.status || row.status || "");
    const amountFen = asNumber(row.amountFen);
    if (!values[rewardType]) values[rewardType] = { rewardType, pendingAmountFen: 0, settledAmountFen: 0 };
    if (status === "PENDING") {
      values[rewardType].pendingAmountFen += amountFen;
      pendingAmountFen += amountFen;
    }
    if (status === "SETTLED") {
      values[rewardType].settledAmountFen += amountFen;
      settledAmountFen += amountFen;
    }
  });
  const categories = REWARD_TYPES.map((rewardType) => values[rewardType] || { rewardType, pendingAmountFen: 0, settledAmountFen: 0 })
    .filter((item) => rewardCategoryVisible(item.rewardType, identityLevel, item.pendingAmountFen + item.settledAmountFen));
  return { pendingAmountFen, settledAmountFen, categories };
}

function periodStart(now, type) {
  const date = now instanceof Date ? now : new Date(now);
  const china = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  let month = china.getUTCMonth();
  let day = china.getUTCDate();
  if (type === "month") day = 1;
  if (type === "quarter") {
    month = Math.floor(month / 3) * 3;
    day = 1;
  }
  return new Date(Date.UTC(china.getUTCFullYear(), month, day, 0, 0, 0) - 8 * 60 * 60 * 1000);
}

function summarizeTeamOrders(orders, performanceByOrderId, now) {
  const points = {
    today: periodStart(now, "today").getTime(),
    month: periodStart(now, "month").getTime(),
    quarter: periodStart(now, "quarter").getTime()
  };
  const confirmedStatuses = new Set(["PAID", "SHIPPED", "RECEIVED"]);
  const summaries = {};
  Object.keys(points).forEach((key) => { summaries[key] = { orderCount: 0, orderAmountFen: 0, performanceFen: 0 }; });
  (orders || []).forEach((order) => {
    const createdAt = new Date(order.createdAt).getTime();
    Object.keys(points).forEach((key) => {
      if (!Number.isNaN(createdAt) && createdAt >= points[key]) {
        summaries[key].orderCount += 1;
        if (confirmedStatuses.has(order.status)) summaries[key].orderAmountFen += asNumber(order.payAmountFen);
        const performance = performanceByOrderId && performanceByOrderId[order._id];
        if (performance) summaries[key].performanceFen += asNumber(performance.performanceFen);
      }
    });
  });
  return summaries;
}

module.exports = {
  REWARD_TYPES,
  SETTLEMENT_LEVELS,
  asNumber,
  maskPhone,
  maskNickname,
  mergeQualificationRules,
  getQuarterProgress,
  getPermanentGrowth,
  buildRewardSummary,
  summarizeTeamOrders
};
