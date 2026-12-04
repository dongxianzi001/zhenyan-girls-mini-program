// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { calculatePeerRewardFen } = require("./v3-team-peer-reward");
const { V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");

const LEVELS = new Set(["MEMBER", "DISTRICT", "CITY", "PROVINCE"]);
const validDate = (value) => value instanceof Date && Number.isFinite(value.getTime());
const validId = (value) => typeof value === "string" && value.startsWith("V3_MEMBER:")
  && value.length > "V3_MEMBER:".length && value.trim() === value;
function fail(code) { throw Object.assign(new Error(code), { code }); }

// Pure calculation over facts established by a trusted caller. This function
// neither authenticates a ledger event nor posts a reward. In particular,
// simulation records must never be passed as a formal TEAM posting.
function calculateEligibility({ team, parentMemberId, childGrade, parentGrade }, simulation) {
  if (!team || team.type !== "TEAM" || team.domain !== "V3"
    || (simulation ? team.status !== "SIMULATED_POSTED" || team.fundDomain !== "TEST_SIMULATION" || team.isTestData !== true
      : team.status !== "TEAM_POSTED" || team.fundDomain !== "FORMAL" || team.isTestData !== false)
    || typeof team.id !== "string" || !team.id.trim() || team.id !== team.id.trim()
    || !validId(team.beneficiaryMemberId) || !validId(parentMemberId)
    || team.beneficiaryMemberId === parentMemberId
    || !Number.isSafeInteger(team.amountFen) || team.amountFen <= 0
    || !validDate(team.receivedAt) || !validDate(team.postedAt) || team.receivedAt > team.postedAt) fail("V3_PEER_SOURCE_INVALID");
  for (const [grade, memberId] of [[childGrade, team.beneficiaryMemberId], [parentGrade, parentMemberId]]) {
    if (!grade || grade.memberId !== memberId || !LEVELS.has(grade.level)
      || !validDate(grade.effectiveAt) || grade.effectiveAt > team.postedAt
      || !["INITIAL_MEMBER", "AUTO", "MANUAL"].includes(grade.source)
      || !Array.isArray(grade.appliedManualEffectiveDates)
      || grade.appliedManualEffectiveDates.some((at) => !validDate(at) || at > team.postedAt)
      || (grade.source === "MANUAL" && !grade.appliedManualEffectiveDates.some((at) => at.getTime() === grade.effectiveAt.getTime()))) fail("V3_PEER_GRADE_INVALID");
  }
  // The caller must obtain this direct parent from the frozen V3 relationship;
  // a mere ancestor or a client-provided ID cannot establish eligibility.
  if (team.directParentMemberId !== parentMemberId) fail("V3_PEER_RELATION_INVALID");
  if (childGrade.level !== parentGrade.level || childGrade.level === "MEMBER") {
    return { eligible: false, reason: "NOT_SAME_AGENT_LEVEL" };
  }
  if ([childGrade, parentGrade].some((grade) => grade.appliedManualEffectiveDates.some((at) => at > team.receivedAt))) {
    fail("V3_PEER_MANUAL_CROSS_PERIOD_UNRESOLVED");
  }
  const month = new Date(team.postedAt.getTime() + 8 * 3600000).toISOString().slice(0, 7);
  return { eligible: true, sourceTeamId: team.id, beneficiaryMemberId: parentMemberId,
    subordinateMemberId: team.beneficiaryMemberId, level: childGrade.level, month,
    amountFen: calculatePeerRewardFen(team.amountFen, childGrade.level), ruleVersion: V3_FINANCE_RULE_VERSION };
}

// Kept separate from the formal entry: the result is a preview, never a ledger posting.
function calculatePeerEligibility(args) { return calculateEligibility(args, false); }
function calculateSimulatedPeerEligibility(args) {
  const result = calculateEligibility(args, true);
  return Object.assign({}, result, { fundDomain: "TEST_SIMULATION", isTestData: true, status: "PREVIEW_ONLY" });
}
module.exports = { calculatePeerEligibility, calculateSimulatedPeerEligibility };
