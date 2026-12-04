// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { assertV3GradeSettlementReady } = require("./v3-grade-settlement-gate");
const { monthStart } = require("./v3-manual-grant");
const { receiptMonth } = require("./v3-receipt-month-fence");
const { promotionItemHash } = require("./v3-monthly-plan-digest");
const { grantHash } = require("./v3-monthly-promotion-activate");
const { matchesFundDomain } = require("./v3-formal-order-runtime");
const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal economic callers provide the frozen ancestor IDs and trusted event
// time. Never substitute a member's current identity for a historical level.
async function resolveV3GradesAt({ db, memberIds, at, runtimeContext = {}, includeManualHistory = false, formal = false }) {
  await assertV3GradeSettlementReady({ db, at, runtimeContext, formal });
  if (!Array.isArray(memberIds) || memberIds.length > 101 || new Set(memberIds).size !== memberIds.length
    || memberIds.some((id) => typeof id !== "string" || !id.startsWith("V3_MEMBER:") || id.length <= 10 || id.trim() !== id)) fail("V3_GRADE_MEMBER_INVALID");
  const result = [];
  for (const memberId of memberIds) {
    const userId = memberId.slice("V3_MEMBER:".length);
    const member = await find(db, "v3EconomicMembers", memberId);
    const identity = await find(db, "v3InitialMemberIdentities", `INITIAL_MEMBER:${userId}`);
    if (!member || member.domain !== "V3" || member.userId !== userId || !identity || identity.domain !== "V3"
      || identity.userId !== userId || identity.memberId !== memberId || identity.type !== "INITIAL_MEMBER" || identity.level !== "MEMBER"
      || !date(identity.createdAt) || !date(identity.effectiveAt) || identity.effectiveAt > at) fail("V3_GRADE_MEMBER_INVALID");
    if (formal && (!matchesFundDomain(member, true) || !matchesFundDomain(identity, true))) fail("V3_GRADE_MEMBER_INVALID");
    const events = []; let after = "";
    for (;;) {
      const filter = { domain: "V3", memberId };
      if (after) filter._id = db.command.gt(after);
      const page = await db.collection("v3GradeEvents").where(filter).orderBy("_id", "asc").limit(100).get();
      if (!Array.isArray(page.data)) fail("V3_GRADE_HISTORY_INVALID");
      for (const event of page.data) {
        if (!event || typeof event._id !== "string" || !event._id || event._id <= after) fail("V3_GRADE_HISTORY_INVALID");
        events.push(event); after = event._id;
      }
      if (events.length > 5000) fail("V3_GRADE_HISTORY_LIMIT");
      if (page.data.length < 100) break;
    }
    const applicable = [];
    for (const event of events) {
      if (!event || event.domain !== "V3" || event.memberId !== memberId || !date(event.effectiveAt)) fail("V3_GRADE_HISTORY_INVALID");
      if (event.effectiveAt > at) continue;
      if (!matchesFundDomain(event, formal)) fail("V3_GRADE_HISTORY_UNVERIFIED");
      const month = receiptMonth(event.effectiveAt);
      if (event.effectiveAt.getTime() !== monthStart(month).getTime() || event.effectiveAt < identity.effectiveAt
        || !["AUTO", "MANUAL"].includes(event.source) || !["APPLIED", "SUPERSEDED"].includes(event.outcome)
        || LEVELS.indexOf(event.fromLevel) < 0 || LEVELS.indexOf(event.toLevel) < 0
        || event.countsForCultivation !== (event.source === "AUTO")) fail("V3_GRADE_HISTORY_INVALID");
      const runId = `V3_PROMOTION_RUN:${month}`;
      const run = await find(db, "v3MonthlyPromotionRuns", runId);
      if (!matchesFundDomain(run, formal) || run.domain !== "V3" || run.effectiveMonth !== month || run.status !== "COMPLETE"
        || !date(run.effectiveAt) || run.effectiveAt.getTime() !== event.effectiveAt.getTime()
        || run.snapshotVerified !== true || run.predecessorComplete !== true || run.receiptFenceVerified !== true
        || !Number.isSafeInteger(run.planCount) || run.planCount < 0 || run.nextIndex !== run.planCount
        || !Array.isArray(run.itemHashes) || run.itemHashes.length !== run.planCount
        || !Array.isArray(run.manualGrantIds) || !Array.isArray(run.manualGrantHashes)
        || run.manualGrantIds.length !== run.manualGrantHashes.length || run.manualNextIndex !== run.manualGrantIds.length) fail("V3_GRADE_HISTORY_UNVERIFIED");
      if (event.source === "AUTO") {
        const prefix = `V3_GRADE_EVENT:AUTO:${month}:`;
        if (typeof event._id !== "string" || !event._id.startsWith(prefix)) fail("V3_GRADE_HISTORY_INVALID");
        const suffix = event._id.slice(prefix.length); const index = Number(suffix);
        if (!Number.isSafeInteger(index) || index < 0 || String(index) !== suffix || !Array.isArray(run.itemHashes)
          || index >= run.itemHashes.length || run.nextIndex <= index || event.outcome !== "APPLIED") fail("V3_GRADE_HISTORY_UNVERIFIED");
        const itemId = `V3_PROMOTION_ITEM:${month}:${index}`;
        const item = await find(db, "v3MonthlyPromotionItems", itemId);
        if (!matchesFundDomain(item, formal) || item.domain !== "V3" || item.status !== "DONE" || item.index !== index || item.runId !== runId
          || item.memberId !== memberId || item.fromLevel !== event.fromLevel || item.toLevel !== event.toLevel
          || event.runId !== runId || event.itemId !== itemId
          || promotionItemHash(Object.assign({ effectiveMonth: month }, item)) !== run.itemHashes[index]) fail("V3_GRADE_HISTORY_UNVERIFIED");
      } else {
        if (typeof event.grantId !== "string" || event._id !== `V3_GRADE_EVENT:${event.grantId}`
          || !Array.isArray(run.manualGrantIds) || !Array.isArray(run.manualGrantHashes)
          || run.manualGrantIds.length !== run.manualGrantHashes.length) fail("V3_GRADE_HISTORY_INVALID");
        const index = run.manualGrantIds.indexOf(event.grantId);
        const grant = await find(db, "v3ManualGradeGrants", event.grantId);
        if (index < 0 || run.manualNextIndex <= index || !matchesFundDomain(grant, formal) || grant.memberId !== memberId
          || grant.effectiveMonth !== month || grant.status !== event.outcome || grantHash(grant) !== run.manualGrantHashes[index]) fail("V3_GRADE_HISTORY_UNVERIFIED");
        if (event.outcome === "APPLIED" ? event.toLevel !== grant.targetLevel || LEVELS.indexOf(event.toLevel) <= LEVELS.indexOf(event.fromLevel)
          : event.toLevel !== event.fromLevel || LEVELS.indexOf(grant.targetLevel) > LEVELS.indexOf(event.fromLevel)) fail("V3_GRADE_HISTORY_INVALID");
      }
      applicable.push(event);
    }
    applicable.sort((a, b) => a.effectiveAt - b.effectiveAt || LEVELS.indexOf(a.fromLevel) - LEVELS.indexOf(b.fromLevel)
      || (a.outcome === b.outcome ? (a._id < b._id ? -1 : 1) : a.outcome === "APPLIED" ? -1 : 1));
    let level = "MEMBER"; let effectiveAt = identity.effectiveAt; let source = "INITIAL_MEMBER"; let grantId = null;
    for (const event of applicable) {
      if (event.fromLevel !== level) fail("V3_GRADE_HISTORY_INCONSISTENT");
      if (event.outcome === "APPLIED") { level = event.toLevel; effectiveAt = event.effectiveAt; source = event.source; grantId = event.grantId || null; }
    }
    const resolved = { memberId, level, effectiveAt, source, grantId };
    if (includeManualHistory === true) {
      resolved.appliedManualEffectiveDates = applicable
        .filter((event) => event.source === "MANUAL" && event.outcome === "APPLIED")
        .map((event) => event.effectiveAt);
    }
    result.push(resolved);
  }
  return result;
}
module.exports = { resolveV3GradesAt };
