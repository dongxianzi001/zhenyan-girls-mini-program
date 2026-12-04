// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const TEAM_RATES = Object.freeze({ MEMBER: 0, DISTRICT: 300, CITY: 500, PROVINCE: 800 });
const PEER_RATES = Object.freeze({ DISTRICT: 5000, CITY: 5000, PROVINCE: 2000 });

function amountAtRate(amountFen, rateBps) {
  if (!Number.isSafeInteger(amountFen) || amountFen <= 0) {
    throw new RangeError("INVALID_REWARD_BASE_FEN");
  }
  // Integer arithmetic preserves HALF_UP even for large safe integer amounts.
  return Number((BigInt(amountFen) * BigInt(rateBps) + 5000n) / 10000n);
}

// Callers must establish a valid market base before calculating TEAM.
function calculateTeamRewardFen(eligibleMarketAmountFen, level) {
  if (!Object.prototype.hasOwnProperty.call(TEAM_RATES, level)) throw new RangeError("INVALID_AGENT_LEVEL");
  return amountAtRate(eligibleMarketAmountFen, TEAM_RATES[level]);
}

// Callers must verify direct same-level eligibility at TEAM_POSTED; PEER is
// never a valid base and historical entitlement cannot be inferred here.
function calculatePeerRewardFen(postedTeamRewardFen, level) {
  if (!Object.prototype.hasOwnProperty.call(PEER_RATES, level)) throw new RangeError("INVALID_PEER_LEVEL");
  return amountAtRate(postedTeamRewardFen, PEER_RATES[level]);
}

module.exports = { calculateTeamRewardFen, calculatePeerRewardFen };
