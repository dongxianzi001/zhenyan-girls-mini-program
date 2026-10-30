const LEVEL_META = {
  MEMBER: { label: "普通会员", shortLabel: "会员" },
  DISTRICT: { label: "区代", shortLabel: "区代" },
  CITY: { label: "市代", shortLabel: "市代" },
  PROVINCE: { label: "省代", shortLabel: "省代" }
};

const REWARD_META = {
  DIRECT_REWARD: { label: "直属循环奖励", shortLabel: "直属奖励" },
  CITY_UMBRELLA_REWARD: { label: "市代伞下奖励", shortLabel: "市代伞下" },
  PROVINCE_UMBRELLA_REWARD: { label: "省代伞下奖励", shortLabel: "省代伞下" },
  TEAM_REWARD: { label: "季度团队奖励", shortLabel: "季度团队奖" },
  CITY_REWARD: { label: "历史市级区域奖", shortLabel: "历史市级奖" },
  PROVINCE_REWARD: { label: "历史省级区域奖", shortLabel: "历史省级奖" }
};

const REWARD_STATUS_TEXT = { PENDING: "待结算", SETTLED: "已结算", CANCELLED: "已取消" };

function levelText(value) {
  return (LEVEL_META[value] || LEVEL_META.MEMBER).label;
}

function rewardText(value) {
  return (REWARD_META[value] || { label: "奖励收入" }).label;
}

function relationText(depth) {
  const value = Number(depth) || 1;
  if (value === 1) return "直属";
  if (value === 2) return "二级团队";
  return "三级+团队";
}

module.exports = { LEVEL_META, REWARD_META, REWARD_STATUS_TEXT, levelText, rewardText, relationText };
