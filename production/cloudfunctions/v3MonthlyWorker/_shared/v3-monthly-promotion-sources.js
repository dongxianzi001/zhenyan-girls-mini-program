// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { monthStart } = require("./v3-manual-grant");
const BASELINE = "V3-BUSINESS-BASELINE-20261031-REV2";
const id = (value) => typeof value === "string" && value.length > 0 && value.trim() === value;
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }

// Verify the complete pre-cutoff snapshot obtained by a trusted coordinator.
// This does not prove that a caller fetched every event or froze concurrent
// receipt commits; the coordinator must enforce those prerequisites.
function verifyMonthlyPromotionSources({ effectiveMonth, events, tasks, lifetimeSources, contributions, directQualifications }) {
  const cutoff = monthStart(effectiveMonth);
  if (![events, tasks, lifetimeSources, contributions, directQualifications].every(Array.isArray)) fail("V3_MONTH_SOURCES_INVALID");
  const byId = (records, code) => {
    const map = new Map();
    for (const row of records) {
      if (!row || !id(row._id) || map.has(row._id)) fail(code);
      map.set(row._id, row);
    }
    return map;
  };
  const taskMap = byId(tasks, "V3_MONTH_TASK_INVALID");
  const sourceMap = byId(lifetimeSources, "V3_MONTH_L_SOURCE_INVALID");
  const contributionMap = byId(contributions, "V3_MONTH_L_CONTRIBUTION_INVALID");
  const recruitMap = byId(directQualifications, "V3_MONTH_RECRUIT_INVALID");
  const eventIds = new Set();
  const expectedRecruits = new Map();
  const expectedContributions = new Set();
  let eventCount = 0;
  for (const event of events) {
    if (!event || event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || event.baseline !== BASELINE
      || !id(event.orderId) || event._id !== `ORDER_RECEIVED:${event.orderId}` || !date(event.receivedAt)
      || !id(event.buyerMemberId) || !Number.isSafeInteger(event.amountFen) || event.amountFen <= 0
      || !Array.isArray(event.ancestorMemberIds) || event.ancestorMemberIds.length > 100
      || event.ancestorMemberIds.some((ancestor) => !id(ancestor) || ancestor === event.buyerMemberId)
      || new Set(event.ancestorMemberIds).size !== event.ancestorMemberIds.length) fail("V3_MONTH_EVENT_INVALID");
    if (event.receivedAt >= cutoff) fail("V3_MONTH_EVENT_OUTSIDE_CUTOFF");
    if (eventIds.has(event._id)) fail("V3_MONTH_EVENT_DUPLICATE");
    eventIds.add(event._id); eventCount += 1;
    for (const kind of ["LIFETIME", "DIRECT_RECRUIT"]) {
      const task = taskMap.get(`V3_TASK:${kind}:${event._id}`);
      if (!task || task.domain !== "V3" || task.kind !== kind || task.eventId !== event._id || task.status !== "DONE") fail("V3_MONTH_TASK_INCOMPLETE");
    }
    const config = event.performanceConfigSnapshot;
    const known = ["PRINCIPAL", "PARTNER", "MASK"].includes(event.packageCode);
    const fixedQualifies = event.packageCode === "PRINCIPAL" || event.packageCode === "PARTNER";
    if (typeof event.packageCode !== "string" || !/^[A-Z0-9_-]+$/.test(event.packageCode)
      || !config || typeof config.agentUpgradeEligible !== "boolean" || typeof config.directRecruitEligible !== "boolean"
      || (known && (!config.agentUpgradeEligible || config.directRecruitEligible !== fixedQualifies))) fail("V3_MONTH_EVENT_ELIGIBILITY_INVALID");
    const sourceId = `V3_L:${event._id}`;
    const source = sourceMap.get(sourceId);
    if (!source || source.domain !== "V3" || source.eventId !== event._id || source.amountFen !== event.amountFen
      || JSON.stringify(source.ancestorMemberIds) !== JSON.stringify(event.ancestorMemberIds)
      || (!known && source.eligible !== config.agentUpgradeEligible) || (known && source.eligible === false)) fail("V3_MONTH_L_SOURCE_INVALID");
    for (const ancestor of config.agentUpgradeEligible ? event.ancestorMemberIds : []) {
      const contributionId = `${sourceId}:${ancestor}`;
      const contribution = contributionMap.get(contributionId);
      if (!contribution || contribution.domain !== "V3" || contribution.eventId !== event._id
        || contribution.memberId !== ancestor || contribution.amountFen !== event.amountFen
        || !date(contribution.receivedAt) || contribution.receivedAt.getTime() !== event.receivedAt.getTime()) fail("V3_MONTH_L_CONTRIBUTION_INVALID");
      expectedContributions.add(contributionId);
    }
    const qualifies = config.directRecruitEligible;
    if (qualifies && event.ancestorMemberIds.length) {
      const prior = expectedRecruits.get(event.buyerMemberId);
      if (!prior || event.receivedAt < prior.receivedAt || (event.receivedAt.getTime() === prior.receivedAt.getTime() && event._id < prior._id)) {
        expectedRecruits.set(event.buyerMemberId, event);
      }
    }
  }
  if (sourceMap.size !== eventCount || contributionMap.size !== expectedContributions.size || recruitMap.size !== expectedRecruits.size) fail("V3_MONTH_SOURCE_SET_MISMATCH");
  for (const [memberId, event] of expectedRecruits) {
    const fact = recruitMap.get(`V3_RECRUIT:${memberId}`);
    if (!fact || fact.domain !== "V3" || fact.memberId !== memberId || fact.referrerMemberId !== event.ancestorMemberIds[0]
      || fact.eventId !== event._id || fact.orderId !== event.orderId || fact.packageCode !== event.packageCode
      || !date(fact.receivedAt) || fact.receivedAt.getTime() !== event.receivedAt.getTime()) fail("V3_MONTH_RECRUIT_INVALID");
  }
  return { effectiveMonth, effectiveAt: cutoff, eventCount, contributionCount: expectedContributions.size, qualifiedDirectCount: expectedRecruits.size };
}

module.exports = { verifyMonthlyPromotionSources };
