export const AGENT_LEVEL_TEXT = Object.freeze({
  MEMBER: "普通用户",
  DISTRICT: "区代",
  CITY: "市代",
  PROVINCE: "省代"
});

export function agentLevelText(level) {
  return AGENT_LEVEL_TEXT[level] || AGENT_LEVEL_TEXT.MEMBER;
}
