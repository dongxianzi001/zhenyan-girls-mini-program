const assert = require("assert");
const { buildMonthlyMemberSnapshot } = require("../../cloudfunctions/shared/v3-monthly-member-snapshot");
const old = new Date("2026-09-10T00:00:00Z");
const before = new Date("2026-10-31T15:59:59.999Z");
const cutoff = new Date("2026-10-31T16:00:00.000Z");
const october = new Date("2026-09-30T16:00:00.000Z");
const users = ["a", "b", "future"];
const input = { effectiveMonth: "2026-11",
  members: users.map((userId) => ({ _id: `V3_MEMBER:${userId}`, domain: "V3", userId, identityLevel: "PROVINCE" })),
  identities: users.map((userId) => ({ _id: `INITIAL_MEMBER:${userId}`, domain: "V3", userId, memberId: `V3_MEMBER:${userId}`,
    type: "INITIAL_MEMBER", level: "MEMBER", createdAt: userId === "future" ? cutoff : old, effectiveAt: userId === "future" ? cutoff : old })),
  relations: [{ _id: "V3_RELATION:V3_MEMBER:b", domain: "V3", memberId: "V3_MEMBER:b", referrerMemberId: "V3_MEMBER:a", sourceOrderId: "o", boundAt: cutoff }],
  relationEvents: [{ _id: "ORDER_RECEIVED:o", domain: "V3", type: "ORDER_RECEIVED", orderId: "o", receivedAt: before,
    buyerMemberId: "V3_MEMBER:b", ancestorMemberIds: ["V3_MEMBER:a"] }],
  gradeEvents: [
    { _id: "auto", domain: "V3", memberId: "V3_MEMBER:b", source: "AUTO", outcome: "APPLIED", countsForCultivation: true,
      fromLevel: "MEMBER", toLevel: "DISTRICT", effectiveAt: october },
    { _id: "manual", domain: "V3", memberId: "V3_MEMBER:b", source: "MANUAL", outcome: "APPLIED", countsForCultivation: false,
      fromLevel: "DISTRICT", toLevel: "CITY", effectiveAt: october },
    { _id: "later", domain: "V3", memberId: "V3_MEMBER:b", source: "MANUAL", outcome: "APPLIED", countsForCultivation: false,
      fromLevel: "CITY", toLevel: "PROVINCE", effectiveAt: cutoff }
  ] };
const snapshot = buildMonthlyMemberSnapshot(input);
assert.deepStrictEqual(snapshot.members, [{ memberId: "V3_MEMBER:a", parentId: null, level: "MEMBER" },
  { memberId: "V3_MEMBER:b", parentId: "V3_MEMBER:a", level: "CITY" }]);
assert.deepStrictEqual(snapshot.gradeProofs.map((p) => [p.memberId, p.qualificationLevel]), [["V3_MEMBER:b", "DISTRICT"]]);
const laterRelation = structuredClone(input); laterRelation.relationEvents[0].receivedAt = cutoff;
assert.strictEqual(buildMonthlyMemberSnapshot(laterRelation).members[1].parentId, null);
const missingRelation = structuredClone(input); missingRelation.relationEvents = [];
assert.throws(() => buildMonthlyMemberSnapshot(missingRelation), /V3_MONTH_RELATION_INVALID/);
const mismatch = structuredClone(input); mismatch.relationEvents[0].ancestorMemberIds = [];
assert.throws(() => buildMonthlyMemberSnapshot(mismatch), /V3_MONTH_RELATION_INVALID/);
const history = structuredClone(input); history.gradeEvents.shift();
assert.throws(() => buildMonthlyMemberSnapshot(history), /V3_MONTH_GRADE_HISTORY_INCOMPLETE/);
const fabricated = structuredClone(input); fabricated.gradeEvents[1].countsForCultivation = true;
assert.throws(() => buildMonthlyMemberSnapshot(fabricated), /V3_MONTH_GRADE_INVALID/);
const duplicate = structuredClone(input); duplicate.identities.push(duplicate.identities[2]);
assert.throws(() => buildMonthlyMemberSnapshot(duplicate), /V3_MONTH_IDENTITY_INVALID/);
const v2 = structuredClone(input); v2.members[0].domain = "V2";
assert.throws(() => buildMonthlyMemberSnapshot(v2), /V3_MONTH_MEMBER_INVALID/);
console.log("V3 monthly member snapshot tests passed");
