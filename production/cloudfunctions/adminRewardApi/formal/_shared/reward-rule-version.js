// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const REWARD_RULE_VERSION = Object.freeze({
  V1_GEO_REGION: "V1_GEO_REGION",
  V21_TEAM_UMBRELLA: "V21_TEAM_UMBRELLA"
});

function toTime(value) {
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

function isExplicitShanghaiTimestamp(value) {
  return typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?\+08:00$/.test(value)
    && toTime(value) > 0;
}

function normalizeRewardRules(value) {
  const source = value && typeof value === "object" ? value : {};
  const effectiveAt = isExplicitShanghaiTimestamp(source.v21EffectiveAt) ? toTime(source.v21EffectiveAt) : 0;
  return { v21EffectiveAt: effectiveAt ? new Date(effectiveAt).toISOString() : "" };
}

async function getRewardRules(db) {
  const result = await db.collection("systemSettings").where({ key: "rewardRules" }).limit(1).get();
  return normalizeRewardRules(result.data[0] && result.data[0].value);
}

function resolveRewardRuleVersion(order, rewardRules) {
  if (order && Object.values(REWARD_RULE_VERSION).includes(order.rewardRuleVersion)) return order.rewardRuleVersion;
  const effectiveAt = toTime(rewardRules && rewardRules.v21EffectiveAt);
  const receivedAt = toTime(order && (order.receivedAt || order.firstReceivedAt));
  return effectiveAt && receivedAt >= effectiveAt
    ? REWARD_RULE_VERSION.V21_TEAM_UMBRELLA
    : REWARD_RULE_VERSION.V1_GEO_REGION;
}

module.exports = { REWARD_RULE_VERSION, getRewardRules, isExplicitShanghaiTimestamp, normalizeRewardRules, resolveRewardRuleVersion };
