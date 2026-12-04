const assert = require("assert");
const { allocateNationalDividend } = require("../../cloudfunctions/shared/v3-national-dividend");

const members = [
  { memberId: "b", level: "PROVINCE", monthlyPerformanceFen: 10000000 },
  { memberId: "a", level: "CITY", monthlyPerformanceFen: 5000000 },
  { memberId: "c", level: "CITY", monthlyPerformanceFen: 4999999 },
  { memberId: "d", level: "DISTRICT", monthlyPerformanceFen: 20000000 }
];
const result = allocateNationalDividend(10099, members);
assert.strictEqual(result.poolAFen, 100);
assert.strictEqual(result.poolBFen, 100);
assert.deepStrictEqual(result.allocations, [
  { memberId: "a", poolAFen: 50, poolBFen: 33, totalFen: 83 },
  { memberId: "b", poolAFen: 50, poolBFen: 67, totalFen: 117 }
]);
assert.deepStrictEqual(allocateNationalDividend(100, members).allocations, [
  { memberId: "a", poolAFen: 1, poolBFen: 0, totalFen: 1 },
  { memberId: "b", poolAFen: 0, poolBFen: 1, totalFen: 1 }
]);
const tie = [{ memberId: "b", level: "CITY", monthlyPerformanceFen: 5000000 }, { memberId: "a", level: "CITY", monthlyPerformanceFen: 5000000 }];
assert.deepStrictEqual(allocateNationalDividend(100, tie).allocations, [
  { memberId: "a", poolAFen: 1, poolBFen: 1, totalFen: 2 },
  { memberId: "b", poolAFen: 0, poolBFen: 0, totalFen: 0 }
]);
assert.deepStrictEqual(allocateNationalDividend(999, []), { poolAFen: 9, poolBFen: 9, allocations: [], unallocatedAFen: 9, unallocatedBFen: 9 });
assert.throws(() => allocateNationalDividend(100, [members[0], members[0]]), RangeError);
assert.throws(() => allocateNationalDividend(100, [{ memberId: "a", level: "CITY", monthlyPerformanceFen: -1 }]), RangeError);
assert.throws(() => allocateNationalDividend(Number.MAX_SAFE_INTEGER + 1, []), RangeError);
const large = allocateNationalDividend(Number.MAX_SAFE_INTEGER, [
  { memberId: "a", level: "CITY", monthlyPerformanceFen: Number.MAX_SAFE_INTEGER },
  { memberId: "b", level: "CITY", monthlyPerformanceFen: Number.MAX_SAFE_INTEGER }
]);
assert.strictEqual(large.allocations.reduce((sum, item) => sum + item.poolAFen, 0), large.poolAFen);
assert.strictEqual(large.allocations.reduce((sum, item) => sum + item.poolBFen, 0), large.poolBFen);
for (let sales = 0; sales < 10000; sales += 137) {
  const allocation = allocateNationalDividend(sales, members);
  assert.strictEqual(allocation.allocations.reduce((sum, item) => sum + item.poolAFen, 0), allocation.poolAFen);
  assert.strictEqual(allocation.allocations.reduce((sum, item) => sum + item.poolBFen, 0), allocation.poolBFen);
  assert.deepStrictEqual(allocation, allocateNationalDividend(sales, members.slice().reverse()));
}
console.log("V3 national dividend allocation tests passed");
