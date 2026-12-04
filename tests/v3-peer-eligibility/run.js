const assert = require("assert");
const { calculatePeerEligibility, calculateSimulatedPeerEligibility } = require("../../cloudfunctions/shared/v3-peer-eligibility");
const child = "V3_MEMBER:B", parent = "V3_MEMBER:A";
const initial = new Date("2026-10-01T00:00:00Z");
const grade = (memberId, level = "CITY") => ({ memberId, level, source: "AUTO", effectiveAt: initial, appliedManualEffectiveDates: [] });
const team = { id: "TEAM:1", type: "TEAM", status: "TEAM_POSTED", domain: "V3", fundDomain: "FORMAL", isTestData: false,
  beneficiaryMemberId: child, directParentMemberId: parent, amountFen: 3,
  receivedAt: new Date("2026-10-25T00:00:00Z"), postedAt: new Date("2026-10-31T16:00:00Z") };
const run = (overrides = {}) => calculatePeerEligibility({ team, parentMemberId: parent, childGrade: grade(child), parentGrade: grade(parent), ...overrides });
assert.deepStrictEqual(run(), { eligible: true, sourceTeamId: "TEAM:1", beneficiaryMemberId: parent,
  subordinateMemberId: child, level: "CITY", month: "2026-11", amountFen: 2, ruleVersion: "V3_FINANCE_20261013_1" });
assert.strictEqual(run({ childGrade: grade(child, "PROVINCE"), parentGrade: grade(parent, "PROVINCE") }).amountFen, 1);
assert.strictEqual(run({ parentGrade: grade(parent, "DISTRICT") }).eligible, false);
assert.strictEqual(run({ childGrade: grade(child, "MEMBER"), parentGrade: grade(parent, "MEMBER") }).eligible, false);
for (const changes of [{ type: "PEER" }, { status: "SIMULATED_POSTED" }, { fundDomain: "TEST_SIMULATION", isTestData: true }, { isTestData: true }, { receivedAt: new Date("2026-11-02T00:00:00Z") }]) {
  assert.throws(() => run({ team: { ...team, ...changes } }), /V3_PEER_SOURCE_INVALID/);
}
assert.throws(() => run({ team: { ...team, directParentMemberId: "V3_MEMBER:OTHER" } }), /V3_PEER_RELATION_INVALID/);
assert.throws(() => run({ parentGrade: { ...grade(parent), appliedManualEffectiveDates: [new Date("2026-10-31T16:00:00Z")] } }), /V3_PEER_MANUAL_CROSS_PERIOD_UNRESOLVED/);
assert.throws(() => run({ parentGrade: { ...grade(parent), appliedManualEffectiveDates: undefined } }), /V3_PEER_GRADE_INVALID/);
assert.throws(() => run({ parentGrade: { ...grade(parent), source: "MANUAL" } }), /V3_PEER_GRADE_INVALID/);
assert.strictEqual(run({ parentGrade: { ...grade(parent), source: "MANUAL", effectiveAt: initial, appliedManualEffectiveDates: [initial] } }).eligible, true);
const simulatedTeam = { ...team, status: "SIMULATED_POSTED", fundDomain: "TEST_SIMULATION", isTestData: true };
const simulated = calculateSimulatedPeerEligibility({ team: simulatedTeam, parentMemberId: parent, childGrade: grade(child), parentGrade: grade(parent) });
assert.strictEqual(simulated.status, "PREVIEW_ONLY"); assert.strictEqual(simulated.amountFen, 2);
assert.throws(() => calculatePeerEligibility({ team: simulatedTeam, parentMemberId: parent, childGrade: grade(child), parentGrade: grade(parent) }, true), /V3_PEER_SOURCE_INVALID/);
console.log("V3 PEER eligibility tests passed");
