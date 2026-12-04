// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];

function uniqueIds(values) {
  if (!Array.isArray(values) || values.some((id) => typeof id !== "string" || !id.trim() || id !== id.trim())) {
    throw new RangeError("INVALID_QUALIFIED_MEMBER_IDS");
  }
  return new Set(values).size;
}

// Facts must be derived server-side from V3 records through the prior month.
// Market IDs here are qualifying agent nodes, not first-branch identifiers.
function evaluateNextPromotion({ currentLevel, lifetimePerformanceFen, qualifiedDirectMemberIds, cultivationProofs }) {
  const index = LEVELS.indexOf(currentLevel);
  if (index < 0 || !Number.isSafeInteger(lifetimePerformanceFen) || lifetimePerformanceFen < 0 || !Array.isArray(cultivationProofs)) {
    throw new RangeError("INVALID_PROMOTION_FACTS");
  }
  const directCount = uniqueIds(qualifiedDirectMemberIds);
  const districtNodes = new Set();
  const cityNodes = new Set();
  for (const proof of cultivationProofs) {
    if (!proof || typeof proof.memberId !== "string" || !proof.memberId.trim() || proof.memberId !== proof.memberId.trim()
      || !["DISTRICT", "CITY"].includes(proof.qualificationLevel) || !["AUTO", "MANUAL"].includes(proof.source)) {
      throw new RangeError("INVALID_CULTIVATION_PROOF");
    }
    if (proof.source === "MANUAL") continue;
    (proof.qualificationLevel === "DISTRICT" ? districtNodes : cityNodes).add(proof.memberId);
  }
  if (currentLevel === "MEMBER") return { nextLevel: "DISTRICT", eligible: directCount >= 3 && lifetimePerformanceFen >= 10000000 };
  if (currentLevel === "DISTRICT") return { nextLevel: "CITY", eligible: districtNodes.size >= 3 && lifetimePerformanceFen >= 50000000 };
  if (currentLevel === "CITY") return { nextLevel: "PROVINCE", eligible: cityNodes.size >= 2 && lifetimePerformanceFen >= 100000000 };
  return { nextLevel: null, eligible: false };
}

module.exports = { evaluateNextPromotion };
