const assert = require("assert");
const { V3_FINANCE_RULE_VERSION, calculateDirectRewardFen } = require("../../cloudfunctions/shared/v3-direct-reward");

assert.strictEqual(V3_FINANCE_RULE_VERSION, "V3_FINANCE_20261013_1");
for (const [base, expected] of [[995000, 199000], [1990000, 398000], [45000, 9000], [1, 0], [2, 0], [3, 1], [4, 1], [5, 1], [Number.MAX_SAFE_INTEGER, 1801439850948198]]) {
  assert.strictEqual(calculateDirectRewardFen(base), expected, `base ${base}`);
}
for (const invalid of [0, -1, 1.5, NaN, Infinity, "45000", Number.MAX_SAFE_INTEGER + 1]) {
  assert.throws(() => calculateDirectRewardFen(invalid), RangeError);
}
console.log("V3 DIRECT amount tests passed");
