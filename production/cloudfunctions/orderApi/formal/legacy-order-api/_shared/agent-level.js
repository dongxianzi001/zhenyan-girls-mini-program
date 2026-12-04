// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const AGENT_LEVEL = Object.freeze({ MEMBER: "MEMBER", DISTRICT: "DISTRICT", CITY: "CITY", PROVINCE: "PROVINCE" });
const LEVEL_RANK = Object.freeze({ MEMBER: 0, DISTRICT: 1, CITY: 2, PROVINCE: 3 });

const DEFAULT_AGENT_QUALIFICATION_RULES = Object.freeze({
  memberToDistrict: { directValidOrderCount: 9, cumulativeTeamPerformanceFen: 10000000, logic: "OR" },
  districtToCity: { cumulativeTeamPerformanceFen: 100000000 },
  cityToProvince: { directCityAgentCount: 3 },
  quarterlySettlement: { districtTeamPerformanceFen: 10000000, cityTeamPerformanceFen: 30000000, provinceTeamPerformanceFen: 100000000 }
});

function normalizeLevel(level) { return Object.prototype.hasOwnProperty.call(LEVEL_RANK, level) ? level : AGENT_LEVEL.MEMBER; }
function getNextLevel(level) { const rank = LEVEL_RANK[normalizeLevel(level)]; return [AGENT_LEVEL.DISTRICT, AGENT_LEVEL.CITY, AGENT_LEVEL.PROVINCE][rank] || null; }
function getPeriodKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  const chinaDate = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const quarter = Math.floor(chinaDate.getUTCMonth() / 3) + 1;
  return `${chinaDate.getUTCFullYear()}-Q${quarter}`;
}
function getSettlementLevel(identityLevel, downlinePerformanceFen, rules) {
  const caps = normalizeLevel(identityLevel);
  const thresholds = (rules || DEFAULT_AGENT_QUALIFICATION_RULES).quarterlySettlement || DEFAULT_AGENT_QUALIFICATION_RULES.quarterlySettlement;
  const amount = Number(downlinePerformanceFen) || 0;
  let result = AGENT_LEVEL.MEMBER;
  if (amount >= thresholds.districtTeamPerformanceFen) result = AGENT_LEVEL.DISTRICT;
  if (amount >= thresholds.cityTeamPerformanceFen) result = AGENT_LEVEL.CITY;
  if (amount >= thresholds.provinceTeamPerformanceFen) result = AGENT_LEVEL.PROVINCE;
  return LEVEL_RANK[result] > LEVEL_RANK[caps] ? caps : result;
}

module.exports = { AGENT_LEVEL, LEVEL_RANK, DEFAULT_AGENT_QUALIFICATION_RULES, normalizeLevel, getNextLevel, getPeriodKey, getSettlementLevel };
