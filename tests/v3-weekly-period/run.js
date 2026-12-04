const assert = require("assert");
const { weeklySettlementDate } = require("../../cloudfunctions/shared/v3-weekly-period");

const period = (value) => weeklySettlementDate(new Date(value));
assert.strictEqual(period("2026-10-27T13:59:59.999Z"), "2026-10-28");
assert.strictEqual(period("2026-10-27T14:00:00.000Z"), "2026-10-28");
assert.strictEqual(period("2026-10-27T14:00:00.001Z"), "2026-11-04");
assert.strictEqual(period("2026-10-27T16:00:00.000Z"), "2026-11-04");
assert.strictEqual(period("2026-12-29T14:00:00.001Z"), "2027-01-06");
assert.throws(() => weeklySettlementDate(new Date("invalid")), RangeError);
assert.throws(() => weeklySettlementDate("2026-10-27"), RangeError);
console.log("V3 weekly period tests passed");
