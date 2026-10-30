// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { getRewardEligibility } = require("./product-model");

const DIRECT_REWARD_RATES_BPS = Object.freeze([2000, 3000, 5000]);

function asFen(value) {
  const amount = Number(value);
  return Number.isInteger(amount) && amount > 0 ? amount : 0;
}

function hasRewardConfig(order) {
  return Boolean(order) && order.rewardConfigSnapshot && typeof order.rewardConfigSnapshot === "object";
}

function directRewardRateBps(directOrderIndex) {
  const index = Number(directOrderIndex);
  if (!Number.isInteger(index) || index < 1) return 0;
  return DIRECT_REWARD_RATES_BPS[(index - 1) % DIRECT_REWARD_RATES_BPS.length];
}

function calculateDirectReward({ order, referrerUserId, directOrderIndex }) {
  if (!hasRewardConfig(order) || !referrerUserId || !getRewardEligibility(order.rewardConfigSnapshot).directEligible) return null;
  const rewardBaseFen = asFen(order.rewardConfigSnapshot.rewardBaseFen);
  const rateBps = directRewardRateBps(directOrderIndex);
  if (!rewardBaseFen || !rateBps) return null;
  return {
    userId: referrerUserId,
    rewardType: "DIRECT_REWARD",
    amountFen: Math.floor(rewardBaseFen * rateBps / 10000),
    description: `直属推荐奖励 第${directOrderIndex}单 ${rateBps / 100}%`,
    directOrderIndex,
    ruleSnapshot: { rewardBaseFen, rateBps, directEligible: true }
  };
}

function buildRegionReward(order, level, agent) {
  if (!agent || !agent.userId || !hasRewardConfig(order)) return null;
  const eligibility = getRewardEligibility(order.rewardConfigSnapshot);
  if ((level === "CITY" && !eligibility.cityEligible) || (level === "PROVINCE" && !eligibility.provinceEligible)) return null;
  const configKey = level === "CITY" ? "cityRegionRewardFen" : "provinceRegionRewardFen";
  const amountFen = asFen(order.rewardConfigSnapshot[configKey]);
  if (!amountFen) return null;
  const address = order.addressSnapshot || {};
  const rewardType = level === "CITY" ? "CITY_REWARD" : "PROVINCE_REWARD";
  return {
    userId: agent.userId,
    rewardType,
    amountFen,
    description: level === "CITY" ? "市级区域奖励" : "省级区域奖励",
    regionSnapshot: {
      regionLevel: level,
      provinceCode: String(address.province || ""),
      cityCode: String(address.city || ""),
      userId: agent.userId
    },
    ruleSnapshot: { [configKey]: amountFen, packageCode: String(order.packageCode || "") }
  };
}

function calculateRegionRewards({ order, cityAgent, provinceAgent }) {
  if (!hasRewardConfig(order)) return [];
  return [buildRegionReward(order, "CITY", cityAgent), buildRegionReward(order, "PROVINCE", provinceAgent)].filter(Boolean);
}

function buildUmbrellaReward(order, level, winner, performanceRecord) {
  if (!winner || !winner.userId || !performanceRecord || !hasRewardConfig(order)) return null;
  const eligibility = getRewardEligibility(order.rewardConfigSnapshot);
  if ((level === "CITY" && !eligibility.cityEligible) || (level === "PROVINCE" && !eligibility.provinceEligible)) return null;
  const configKey = level === "CITY" ? "cityUmbrellaRewardFen" : "provinceUmbrellaRewardFen";
  const legacyConfigKey = level === "CITY" ? "cityRegionRewardFen" : "provinceRegionRewardFen";
  const amountFen = asFen(order.rewardConfigSnapshot[configKey] !== undefined
    ? order.rewardConfigSnapshot[configKey]
    : order.rewardConfigSnapshot[legacyConfigKey]);
  if (!amountFen) return null;
  const rewardType = level === "CITY" ? "CITY_UMBRELLA_REWARD" : "PROVINCE_UMBRELLA_REWARD";
  const ancestorUserIds = Array.isArray(performanceRecord.ancestorUserIds)
    ? performanceRecord.ancestorUserIds.slice()
    : [];
  return {
    userId: winner.userId,
    rewardType,
    amountFen,
    description: level === "CITY" ? "市代伞下固定奖" : "省代伞下固定奖",
    ruleSnapshot: {
      rewardRuleVersion: String(order.rewardRuleVersion || "V21_TEAM_UMBRELLA"),
      orderId: String(order._id || ""),
      buyerUserId: String(performanceRecord.buyerUserId || ""),
      winnerUserId: winner.userId,
      winnerIdentityLevel: winner.identityLevel,
      ancestorUserIds,
      winnerDepth: winner.depth,
      cutoffLevel: level,
      fixedRewardFen: amountFen,
      rewardConfigSnapshot: Object.assign({}, order.rewardConfigSnapshot),
      createdAt: new Date().toISOString()
    }
  };
}

function calculateUmbrellaRewards({ order, performanceRecord, cityWinner, provinceWinner }) {
  if (!hasRewardConfig(order)) return [];
  return [
    buildUmbrellaReward(order, "CITY", cityWinner, performanceRecord),
    buildUmbrellaReward(order, "PROVINCE", provinceWinner, performanceRecord)
  ].filter(Boolean);
}

module.exports = {
  DIRECT_REWARD_RATES_BPS,
  calculateDirectReward,
  calculateRegionRewards,
  calculateUmbrellaRewards,
  directRewardRateBps,
  hasRewardConfig
};
