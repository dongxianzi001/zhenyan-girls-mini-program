// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { AGENT_LEVEL, LEVEL_RANK, normalizeLevel } = require("./agent-level");

const QUARTER_TEAM_REWARD_RATES_BPS = Object.freeze({
  [AGENT_LEVEL.DISTRICT]: 300,
  [AGENT_LEVEL.CITY]: 500,
  [AGENT_LEVEL.PROVINCE]: 800
});

function asFen(value) {
  const amount = Number(value);
  return Number.isInteger(amount) && amount > 0 ? amount : 0;
}

function rateBpsForLevel(level) {
  return QUARTER_TEAM_REWARD_RATES_BPS[normalizeLevel(level)] || 0;
}

function isSettlementEligible(level) {
  return LEVEL_RANK[normalizeLevel(level)] >= LEVEL_RANK[AGENT_LEVEL.DISTRICT];
}

function buildChildren(users) {
  return (users || []).reduce((map, user) => {
    const parentId = String(user.referrerUserId || "");
    if (!parentId) return map;
    if (!map[parentId]) map[parentId] = [];
    map[parentId].push(user._id);
    return map;
  }, {});
}

function calculateQuarterSettlementPreview({ periodKey, users, quarterlyPerformance, agentProfiles }) {
  const quarterlyByUserId = (quarterlyPerformance || []).filter((item) => item.periodKey === periodKey).reduce((map, item) => { map[item.userId] = item; return map; }, {});
  const profileByUserId = (agentProfiles || []).reduce((map, item) => { map[item.userId] = item; return map; }, {});
  const childrenByUserId = buildChildren(users);
  const findQualifiedDownlines = (userId) => {
    const excludedUserIds = [];
    const visited = new Set([userId]);
    const visit = (currentId) => {
      for (const childId of childrenByUserId[currentId] || []) {
        if (visited.has(childId)) continue;
        visited.add(childId);
        const quarterly = quarterlyByUserId[childId];
        if (quarterly && isSettlementEligible(quarterly.settlementLevel)) {
          excludedUserIds.push(childId);
        } else {
          visit(childId);
        }
      }
    };
    visit(userId);
    return excludedUserIds;
  };

  return (users || []).map((user) => {
    const quarterly = quarterlyByUserId[user._id];
    if (!quarterly || !isSettlementEligible(quarterly.settlementLevel)) return null;
    const teamPerformanceFen = asFen(quarterly.teamPerformanceFen);
    const excludedDownlineUserIds = findQualifiedDownlines(user._id);
    const excludedDownlinePerformanceFen = excludedDownlineUserIds.reduce((total, userId) => total + asFen(quarterlyByUserId[userId] && quarterlyByUserId[userId].teamPerformanceFen), 0);
    const finalPerformanceFen = Math.max(0, teamPerformanceFen - excludedDownlinePerformanceFen);
    const rateBps = rateBpsForLevel(quarterly.settlementLevel);
    return {
      periodKey,
      userId: user._id,
      identityLevel: normalizeLevel(quarterly.identityLevelSnapshot || profileByUserId[user._id] && profileByUserId[user._id].identityLevel),
      settlementLevel: normalizeLevel(quarterly.settlementLevel),
      teamPerformanceFen,
      excludedDownlinePerformanceFen,
      excludedDownlineUserIds,
      finalPerformanceFen,
      rateBps,
      amountFen: Math.floor(finalPerformanceFen * rateBps / 10000),
      ruleSnapshot: {
        source: "quarterlyPerformance",
        rateBps,
        excludedDownlineUserIds,
        excludedDownlinePerformanceFen
      }
    };
  }).filter(Boolean);
}

module.exports = {
  QUARTER_TEAM_REWARD_RATES_BPS,
  calculateQuarterSettlementPreview,
  isSettlementEligible,
  rateBpsForLevel
};
