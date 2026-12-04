// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const THRESHOLDS_FEN = Object.freeze({ CITY: 5000000, PROVINCE: 10000000 });
const VALID_LEVELS = new Set(["MEMBER", "DISTRICT", "CITY", "PROVINCE"]);

function compareIds(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

// The caller must supply deduplicated eligible sales N and each member's
// independent M for the same receipt month, with their effective level.
function allocateNationalDividend(salesFen, members) {
  if (!Number.isSafeInteger(salesFen) || salesFen < 0 || !Array.isArray(members)) {
    throw new RangeError("INVALID_NATIONAL_INPUT");
  }
  const seen = new Set();
  const eligible = [];
  for (const member of members) {
    if (!member || typeof member.memberId !== "string" || !member.memberId.trim()
      || member.memberId !== member.memberId.trim() || seen.has(member.memberId)
      || !VALID_LEVELS.has(member.level) || !Number.isSafeInteger(member.monthlyPerformanceFen)
      || member.monthlyPerformanceFen < 0) {
      throw new RangeError("INVALID_NATIONAL_MEMBER");
    }
    seen.add(member.memberId);
    const threshold = THRESHOLDS_FEN[member.level];
    if (threshold !== undefined && member.monthlyPerformanceFen >= threshold) eligible.push(member);
  }
  eligible.sort((a, b) => compareIds(a.memberId, b.memberId));
  const pool = Math.floor(salesFen / 100);
  if (!eligible.length) return { poolAFen: pool, poolBFen: pool, allocations: [], unallocatedAFen: pool, unallocatedBFen: pool };

  const totalWeight = eligible.reduce((sum, member) => sum + BigInt(member.monthlyPerformanceFen), 0n);
  const amount = BigInt(pool);
  const count = eligible.length;
  const equalBase = Math.floor(pool / count);
  const equalRemainder = pool % count;
  const allocations = eligible.map((member, index) => {
    const weighted = amount * BigInt(member.monthlyPerformanceFen);
    return { memberId: member.memberId, poolAFen: equalBase + (index < equalRemainder ? 1 : 0), poolBFen: Number(weighted / totalWeight), remainder: weighted % totalWeight };
  });
  const weightedRemaining = pool - allocations.reduce((sum, item) => sum + item.poolBFen, 0);
  const ranked = allocations.slice().sort((a, b) => a.remainder === b.remainder
    ? compareIds(a.memberId, b.memberId) : (a.remainder > b.remainder ? -1 : 1));
  for (let i = 0; i < weightedRemaining; i += 1) ranked[i].poolBFen += 1;
  return {
    poolAFen: pool, poolBFen: pool,
    allocations: allocations.map(({ memberId, poolAFen, poolBFen }) => ({ memberId, poolAFen, poolBFen, totalFen: poolAFen + poolBFen })),
    unallocatedAFen: 0, unallocatedBFen: 0
  };
}

module.exports = { allocateNationalDividend };
