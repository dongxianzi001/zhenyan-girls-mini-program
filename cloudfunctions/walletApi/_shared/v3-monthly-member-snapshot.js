// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { monthStart } = require("./v3-manual-grant");
const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
const id = (v) => typeof v === "string" && v.length > 0 && v.trim() === v;
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }

// Input must be an exhaustive set of V3 identities, members, relations and
// grade events, including each relation's source receipt. A coordinator must
// first fence receipts and serialize earlier month processing.
function buildMonthlyMemberSnapshot({ effectiveMonth, identities, members, relations, relationEvents, gradeEvents }) {
  const cutoff = monthStart(effectiveMonth);
  if (![identities, members, relations, relationEvents, gradeEvents].every(Array.isArray)) fail("V3_MONTH_MEMBER_SNAPSHOT_INVALID");
  const memberMap = new Map();
  for (const member of members) {
    if (!member || member.domain !== "V3" || !id(member.userId) || member._id !== `V3_MEMBER:${member.userId}`
      || memberMap.has(member._id)) fail("V3_MONTH_MEMBER_INVALID");
    memberMap.set(member._id, member);
  }
  const nodes = new Map(); const identityMembers = new Set(); const effectiveIdentity = new Map();
  for (const identity of identities) {
    if (!identity || identity.domain !== "V3" || !id(identity.userId) || identity._id !== `INITIAL_MEMBER:${identity.userId}`
      || identity.memberId !== `V3_MEMBER:${identity.userId}` || identity.type !== "INITIAL_MEMBER" || identity.level !== "MEMBER"
      || !date(identity.effectiveAt) || !date(identity.createdAt) || identityMembers.has(identity.memberId)) fail("V3_MONTH_IDENTITY_INVALID");
    if (!memberMap.has(identity.memberId)) fail("V3_MONTH_IDENTITY_INVALID");
    identityMembers.add(identity.memberId);
    effectiveIdentity.set(identity.memberId, identity.effectiveAt);
    // Membership takes effect on its actual initial proof date, not at month start.
    if (identity.effectiveAt >= cutoff) continue;
    nodes.set(identity.memberId, { memberId: identity.memberId, parentId: null, level: "MEMBER" });
  }
  for (const member of memberMap.values()) {
    if (!identityMembers.has(member._id)) fail("V3_MONTH_IDENTITY_INVALID");
  }
  const eventMap = new Map();
  for (const event of relationEvents) {
    if (!event || event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || !id(event.orderId)
      || event._id !== `ORDER_RECEIVED:${event.orderId}` || !date(event.receivedAt) || !id(event.buyerMemberId)
      || !Array.isArray(event.ancestorMemberIds) || eventMap.has(event._id)) fail("V3_MONTH_RELATION_EVENT_INVALID");
    eventMap.set(event._id, event);
  }
  const related = new Set();
  for (const relation of relations) {
    if (!relation || relation.domain !== "V3" || !id(relation.memberId) || !id(relation.referrerMemberId)
      || relation._id !== `V3_RELATION:${relation.memberId}` || !id(relation.sourceOrderId) || !date(relation.boundAt)
      || related.has(relation.memberId)) fail("V3_MONTH_RELATION_INVALID");
    related.add(relation.memberId);
    const event = eventMap.get(`ORDER_RECEIVED:${relation.sourceOrderId}`);
    if (!event || event.buyerMemberId !== relation.memberId || event.ancestorMemberIds[0] !== relation.referrerMemberId) fail("V3_MONTH_RELATION_INVALID");
    if (event.receivedAt >= cutoff) continue;
    if (!nodes.has(relation.memberId) || !nodes.has(relation.referrerMemberId) || relation.memberId === relation.referrerMemberId) fail("V3_MONTH_RELATION_INVALID");
    nodes.get(relation.memberId).parentId = relation.referrerMemberId;
  }
  const seenEvents = new Set();
  const historical = [];
  for (const event of gradeEvents) {
    if (!event || !id(event._id) || seenEvents.has(event._id) || event.domain !== "V3" || !id(event.memberId)
      || !["AUTO", "MANUAL"].includes(event.source) || !["APPLIED", "SUPERSEDED"].includes(event.outcome)
      || !LEVELS.includes(event.fromLevel) || !LEVELS.includes(event.toLevel) || !date(event.effectiveAt)
      || event.countsForCultivation !== (event.source === "AUTO")) fail("V3_MONTH_GRADE_INVALID");
    seenEvents.add(event._id);
    if (event.effectiveAt >= cutoff) continue;
    if (!nodes.has(event.memberId)) fail("V3_MONTH_GRADE_INVALID");
    const local = new Date(event.effectiveAt.getTime() + 8 * 3600000);
    const gradeMonth = `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, "0")}`;
    if (event.effectiveAt.getTime() !== monthStart(gradeMonth).getTime()
      || event.effectiveAt < effectiveIdentity.get(event.memberId)) fail("V3_MONTH_GRADE_INVALID");
    if (event.outcome === "SUPERSEDED") {
      if (event.source !== "MANUAL" || event.fromLevel !== event.toLevel) fail("V3_MONTH_GRADE_INVALID");
      continue;
    }
    if (LEVELS.indexOf(event.toLevel) <= LEVELS.indexOf(event.fromLevel)
      || (event.source === "AUTO" && LEVELS.indexOf(event.toLevel) !== LEVELS.indexOf(event.fromLevel) + 1)) fail("V3_MONTH_GRADE_INVALID");
    historical.push(event);
  }
  historical.sort((a, b) => a.effectiveAt - b.effectiveAt || LEVELS.indexOf(a.fromLevel) - LEVELS.indexOf(b.fromLevel)
    || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));
  const gradeProofs = [];
  for (const event of historical) {
    const member = nodes.get(event.memberId);
    if (member.level !== event.fromLevel) fail("V3_MONTH_GRADE_HISTORY_INCOMPLETE");
    member.level = event.toLevel;
    if (event.source === "AUTO" && ["DISTRICT", "CITY"].includes(event.toLevel)) {
      gradeProofs.push({ domain: "V3", memberId: event.memberId, qualificationLevel: event.toLevel, source: "AUTO", effectiveAt: event.effectiveAt });
    }
  }
  return { effectiveMonth, effectiveAt: cutoff, members: Array.from(nodes.values()), gradeProofs };
}

module.exports = { buildMonthlyMemberSnapshot };
