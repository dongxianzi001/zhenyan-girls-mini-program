// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("crypto");
const { allocateNationalDividend } = require("./v3-national-dividend");

// Keep the field order used by the original preview so existing digests
// survive document serialization that changes object key order.
function nationalSimulationDigest(result) {
  const { month, domain, fundDomain, isTestData, eventCount, salesFen, members, poolAFen, poolBFen, allocations,
    unallocatedAFen, unallocatedBFen } = result;
  const snapshot = { month, domain, fundDomain, isTestData, eventCount, salesFen,
    members: members.map(({ memberId, level, monthlyPerformanceFen }) => ({ memberId, level, monthlyPerformanceFen })),
    poolAFen, poolBFen,
    allocations: allocations.map(({ memberId, poolAFen, poolBFen, totalFen }) => ({ memberId, poolAFen, poolBFen, totalFen })),
    unallocatedAFen, unallocatedBFen };
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

function validSimulatedNationalRun(record, month) {
  const result = record?.result;
  if (!result || record._id !== `V3_SIM_NATIONAL:${month}` || record.month !== month || result.month !== month
    || record.domain !== "V3" || record.fundDomain !== "TEST_SIMULATION" || record.isTestData !== true
    || record.status !== "SIMULATION_COMPLETE" || result.domain !== "V3" || result.fundDomain !== "TEST_SIMULATION"
    || result.isTestData !== true || !Number.isSafeInteger(result.eventCount) || result.eventCount < 0
    || !Array.isArray(result.allocations) || !Array.isArray(result.members)) return false;
  try {
    const expected = allocateNationalDividend(result.salesFen, result.members);
    const balances = ["poolAFen", "poolBFen", "unallocatedAFen", "unallocatedBFen"];
    if (balances.some((field) => result[field] !== expected[field]) || result.allocations.length !== expected.allocations.length) return false;
    const fields = ["memberId", "poolAFen", "poolBFen", "totalFen"];
    return expected.allocations.every((item, index) => fields.every((field) => result.allocations[index]?.[field] === item[field]))
      && nationalSimulationDigest(result) === record.digest;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

module.exports = { nationalSimulationDigest, validSimulatedNationalRun };
