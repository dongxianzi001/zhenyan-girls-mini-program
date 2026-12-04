// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { evaluateNextPromotion } = require("./v3-promotion-eligibility");
const { monthStart } = require("./v3-manual-grant");

const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
const validId = (value) => typeof value === "string" && value.length > 0 && value.trim() === value;
const validDate = (value) => value instanceof Date && Number.isFinite(value.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }

// Pure calculation over a complete, server-verified snapshot. This function
// neither reads a live member total nor applies grades. Its caller must first
// prove all pre-cutoff receipt tasks have finished and reconstruct relations
// and grades as of the cutoff; it must also coordinate manual grants.
function planMonthlyPromotions({ effectiveMonth, members, contributions, directQualifications, gradeProofs }) {
  const cutoff = monthStart(effectiveMonth);
  if (![members, contributions, directQualifications, gradeProofs].every(Array.isArray)) fail("V3_PROMOTION_SNAPSHOT_INVALID");
  const nodes = new Map();
  for (const member of members) {
    if (!member || !validId(member.memberId) || nodes.has(member.memberId) || !LEVELS.includes(member.level)
      || (member.parentId != null && !validId(member.parentId))) fail("V3_PROMOTION_MEMBER_INVALID");
    nodes.set(member.memberId, { memberId: member.memberId, parentId: member.parentId || null,
      level: member.level, lifetimeFen: 0, directIds: [], proofs: [] });
  }
  const depth = new Map();
  for (const node of nodes.values()) {
    let current = node; const seen = new Set(); let count = 0;
    while (current.parentId) {
      if (seen.has(current.memberId) || !nodes.has(current.parentId)) fail("V3_PROMOTION_TREE_INVALID");
      seen.add(current.memberId); current = nodes.get(current.parentId); count += 1;
      if (count > 100) fail("V3_PROMOTION_TREE_INVALID");
    }
    if (seen.has(current.memberId)) fail("V3_PROMOTION_TREE_INVALID");
    depth.set(node.memberId, count);
  }
  const contributionKeys = new Set();
  for (const fact of contributions) {
    if (!fact || fact.domain !== "V3" || !validId(fact.eventId) || !nodes.has(fact.memberId)
      || !validDate(fact.receivedAt) || !Number.isSafeInteger(fact.amountFen) || fact.amountFen <= 0) fail("V3_PROMOTION_L_INVALID");
    if (fact.receivedAt >= cutoff) continue;
    const key = JSON.stringify([fact.memberId, fact.eventId]);
    if (contributionKeys.has(key)) fail("V3_PROMOTION_L_DUPLICATE");
    contributionKeys.add(key);
    const node = nodes.get(fact.memberId);
    node.lifetimeFen += fact.amountFen;
    if (!Number.isSafeInteger(node.lifetimeFen)) fail("V3_PROMOTION_L_OVERFLOW");
  }
  const qualified = new Set();
  for (const fact of directQualifications) {
    if (!fact || fact.domain !== "V3" || !nodes.has(fact.memberId) || !nodes.has(fact.referrerMemberId)
      || !validDate(fact.receivedAt) || nodes.get(fact.memberId).parentId !== fact.referrerMemberId) fail("V3_PROMOTION_DIRECT_INVALID");
    if (fact.receivedAt >= cutoff) continue;
    if (qualified.has(fact.memberId)) fail("V3_PROMOTION_DIRECT_DUPLICATE");
    qualified.add(fact.memberId);
    nodes.get(fact.referrerMemberId).directIds.push(fact.memberId);
  }
  const proofKeys = new Set();
  const addProofToAncestors = (memberId, qualificationLevel) => {
    let parentId = nodes.get(memberId).parentId;
    while (parentId) {
      nodes.get(parentId).proofs.push({ memberId, qualificationLevel, source: "AUTO" });
      parentId = nodes.get(parentId).parentId;
    }
  };
  for (const proof of gradeProofs) {
    if (!proof || proof.domain !== "V3" || !nodes.has(proof.memberId) || !["DISTRICT", "CITY"].includes(proof.qualificationLevel)
      || !["AUTO", "MANUAL"].includes(proof.source) || !validDate(proof.effectiveAt)) fail("V3_PROMOTION_PROOF_INVALID");
    if (proof.effectiveAt >= cutoff || proof.source === "MANUAL") continue;
    if (LEVELS.indexOf(nodes.get(proof.memberId).level) < LEVELS.indexOf(proof.qualificationLevel)) fail("V3_PROMOTION_PROOF_INVALID");
    const key = JSON.stringify([proof.memberId, proof.qualificationLevel]);
    if (proofKeys.has(key)) fail("V3_PROMOTION_PROOF_DUPLICATE");
    proofKeys.add(key);
    addProofToAncestors(proof.memberId, proof.qualificationLevel);
  }
  const ordered = Array.from(nodes.values()).sort((a, b) => depth.get(b.memberId) - depth.get(a.memberId)
    || (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0));
  const promotions = [];
  for (const node of ordered) {
    for (;;) {
      const outcome = evaluateNextPromotion({ currentLevel: node.level, lifetimePerformanceFen: node.lifetimeFen,
        qualifiedDirectMemberIds: node.directIds, cultivationProofs: node.proofs });
      if (!outcome.eligible) break;
      promotions.push({ memberId: node.memberId, fromLevel: node.level, toLevel: outcome.nextLevel,
        effectiveAt: cutoff, lifetimePerformanceFen: node.lifetimeFen });
      node.level = outcome.nextLevel;
      if (["DISTRICT", "CITY"].includes(node.level)) addProofToAncestors(node.memberId, node.level);
    }
  }
  return { effectiveMonth, effectiveAt: cutoff, promotions };
}

module.exports = { planMonthlyPromotions };
