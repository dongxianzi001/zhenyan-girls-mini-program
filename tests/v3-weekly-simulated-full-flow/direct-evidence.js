const assert = require("assert");
const { evidenceHash, directEvidenceHash } = require("../../cloudfunctions/shared/v3-weekly-evidence");

const event = { _id: "ORDER_RECEIVED:o", orderId: "o", buyerMemberId: "buyer", buyerUserId: "user",
  amountFen: 45000, receivedAt: new Date("2026-11-17T06:00:00Z"), packageCode: "MASK",
  ancestorMemberIds: ["referrer"], rewardConfigSnapshot: { directEligible: true },
  performanceConfigSnapshot: { teamPerformanceEligible: true } };
const order = { paidAt: new Date("2026-11-17T05:00:00Z"), shippedAt: new Date("2026-11-17T05:30:00Z"),
  items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }],
  rewardConfigSnapshot: { directEligible: true }, performanceConfigSnapshot: { teamPerformanceEligible: true } };
const first = directEvidenceHash(event, order);
assert.match(first, /^[a-f0-9]{64}$/);
assert.notStrictEqual(first, evidenceHash(event, order, []));
assert.notStrictEqual(evidenceHash(event, order, []), evidenceHash(event, order, [{ memberId: "referrer", level: "CITY" }]));
assert.strictEqual(directEvidenceHash(event, order), first);
assert.notStrictEqual(directEvidenceHash({ ...event, amountFen: 45001 }, order), first);
assert.notStrictEqual(directEvidenceHash({ ...event, ancestorMemberIds: ["other"] }, order), first);
assert.throws(() => directEvidenceHash(event, { ...order, paidAt: null }), /V3_WEEK_EVIDENCE_INVALID/);
console.log("DIRECT evidence is independent of market recipients and preserves source checks");
