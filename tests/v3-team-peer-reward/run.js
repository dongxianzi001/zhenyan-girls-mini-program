const assert = require("assert");
const { calculateTeamRewardFen, calculatePeerRewardFen } = require("../../cloudfunctions/shared/v3-team-peer-reward");

for (const [level, expected] of [["MEMBER", 0], ["DISTRICT", 300], ["CITY", 500], ["PROVINCE", 800]]) {
  assert.strictEqual(calculateTeamRewardFen(10000, level), expected);
}
assert.strictEqual(calculateTeamRewardFen(15000000, "PROVINCE"), 1200000);
assert.strictEqual(calculateTeamRewardFen(10000000, "CITY"), 500000);
assert.strictEqual(calculateTeamRewardFen(50, "DISTRICT"), 2);
assert.strictEqual(calculatePeerRewardFen(1, "DISTRICT"), 1);
assert.strictEqual(calculatePeerRewardFen(1, "CITY"), 1);
assert.strictEqual(calculatePeerRewardFen(3, "PROVINCE"), 1);
assert.strictEqual(calculatePeerRewardFen(2, "PROVINCE"), 0);
assert.throws(() => calculatePeerRewardFen(1, "MEMBER"), RangeError);
assert.throws(() => calculateTeamRewardFen(1, "UNKNOWN"), RangeError);
for (const invalid of [0, -1, 1.5, "100", Infinity, Number.MAX_SAFE_INTEGER + 1]) {
  assert.throws(() => calculateTeamRewardFen(invalid, "CITY"), RangeError);
  assert.throws(() => calculatePeerRewardFen(invalid, "CITY"), RangeError);
}
console.log("V3 TEAM and PEER amount tests passed");
