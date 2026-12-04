const assert = require("assert");
const { planMonthlyPromotions } = require("../../cloudfunctions/shared/v3-monthly-promotion-plan");
const before = new Date("2026-10-31T15:59:59.999Z");
const boundary = new Date("2026-10-31T16:00:00.000Z");
const members = [
  { memberId: "A", parentId: null, level: "DISTRICT" },
  { memberId: "B", parentId: "A", level: "DISTRICT" },
  { memberId: "C", parentId: "B", level: "DISTRICT" },
  { memberId: "D", parentId: "C", level: "MEMBER" },
  ...["E", "F", "G"].map((memberId) => ({ memberId, parentId: "D", level: "MEMBER" }))
];
const input = { effectiveMonth: "2026-11", members,
  contributions: [
    { domain: "V3", eventId: "a", memberId: "A", amountFen: 50000000, receivedAt: before },
    { domain: "V3", eventId: "d", memberId: "D", amountFen: 10000000, receivedAt: before }
  ],
  directQualifications: ["E", "F", "G"].map((memberId) => ({ domain: "V3", memberId, referrerMemberId: "D", receivedAt: before })),
  gradeProofs: ["B", "C"].map((memberId) => ({ domain: "V3", memberId, qualificationLevel: "DISTRICT", source: "AUTO", effectiveAt: before }))
};
const plan = planMonthlyPromotions(input);
assert.strictEqual(plan.effectiveAt.toISOString(), boundary.toISOString());
assert.deepStrictEqual(plan.promotions.map(({ memberId, fromLevel, toLevel }) => [memberId, fromLevel, toLevel]),
  [["D", "MEMBER", "DISTRICT"], ["A", "DISTRICT", "CITY"]]);
const manual = structuredClone(input); manual.gradeProofs[1].source = "MANUAL";
assert.deepStrictEqual(planMonthlyPromotions(manual).promotions.map((item) => item.memberId), ["D"]);
const futureProof = structuredClone(input); futureProof.gradeProofs[1].effectiveAt = boundary;
assert.deepStrictEqual(planMonthlyPromotions(futureProof).promotions.map((item) => item.memberId), ["D"]);
const late = structuredClone(input); late.contributions[1].receivedAt = boundary;
assert.deepStrictEqual(planMonthlyPromotions(late).promotions, []);
const lateRecruit = structuredClone(input); lateRecruit.directQualifications[2].receivedAt = boundary;
assert.deepStrictEqual(planMonthlyPromotions(lateRecruit).promotions, []);
const repeat = structuredClone(input); repeat.contributions.push(repeat.contributions[0]);
assert.throws(() => planMonthlyPromotions(repeat), /V3_PROMOTION_L_DUPLICATE/);
const repeatRecruit = structuredClone(input); repeatRecruit.directQualifications.push(repeatRecruit.directQualifications[0]);
assert.throws(() => planMonthlyPromotions(repeatRecruit), /V3_PROMOTION_DIRECT_DUPLICATE/);
const wrongParent = structuredClone(input); wrongParent.directQualifications[0].referrerMemberId = "A";
assert.throws(() => planMonthlyPromotions(wrongParent), /V3_PROMOTION_DIRECT_INVALID/);
const repeatProof = structuredClone(input); repeatProof.gradeProofs.push(repeatProof.gradeProofs[0]);
assert.throws(() => planMonthlyPromotions(repeatProof), /V3_PROMOTION_PROOF_DUPLICATE/);
const overflow = structuredClone(input); overflow.contributions[0].amountFen = Number.MAX_SAFE_INTEGER;
overflow.contributions.push({ domain: "V3", eventId: "extra", memberId: "A", amountFen: 1, receivedAt: before });
assert.throws(() => planMonthlyPromotions(overflow), /V3_PROMOTION_L_OVERFLOW/);
const cycle = structuredClone(input); cycle.members[0].parentId = "D";
assert.throws(() => planMonthlyPromotions(cycle), /V3_PROMOTION_TREE_INVALID/);
const missing = structuredClone(input); missing.members[0].parentId = "missing";
assert.throws(() => planMonthlyPromotions(missing), /V3_PROMOTION_TREE_INVALID/);
const v2 = structuredClone(input); v2.contributions[0].domain = "V2";
assert.throws(() => planMonthlyPromotions(v2), /V3_PROMOTION_L_INVALID/);
assert.throws(() => planMonthlyPromotions({ ...input, effectiveMonth: "2026-13" }), /V3_GRANT_MONTH_INVALID/);
assert.strictEqual(input.members[3].level, "MEMBER");
const provinceInput = { effectiveMonth: "2026-11", members: [
  { memberId: "P", level: "CITY" }, { memberId: "X", parentId: "P", level: "CITY" },
  { memberId: "Y", parentId: "X", level: "CITY" }
], contributions: [{ domain: "V3", memberId: "P", eventId: "sale", amountFen: 100000000, receivedAt: before }],
directQualifications: [], gradeProofs: ["X", "Y"].map((memberId) => ({ domain: "V3", memberId, qualificationLevel: "CITY", source: "AUTO", effectiveAt: before })) };
assert.deepStrictEqual(planMonthlyPromotions(provinceInput).promotions.map((item) => [item.memberId, item.toLevel]), [["P", "PROVINCE"]]);
console.log("V3 monthly promotion plan tests passed");
