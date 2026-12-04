const assert = require("assert");
const { verifyMonthlyPromotionSources } = require("../../cloudfunctions/shared/v3-monthly-promotion-sources");
const t1 = new Date("2026-10-20T01:00:00Z");
const t2 = new Date("2026-10-25T01:00:00Z");
function event(orderId, receivedAt, packageCode = "PRINCIPAL") {
  return { _id: `ORDER_RECEIVED:${orderId}`, domain: "V3", type: "ORDER_RECEIVED", orderId,
    baseline: "V3-BUSINESS-BASELINE-20261031-REV2", receivedAt, buyerMemberId: "child",
    ancestorMemberIds: ["parent", "grandparent"], amountFen: packageCode === "MASK" ? 45000 : 995000,
    packageCode, performanceConfigSnapshot: { agentUpgradeEligible: true, directRecruitEligible: packageCode !== "MASK" } };
}
const events = [event("later", t2), event("earlier", t1), event("mask", t2, "MASK")];
const tasks = events.flatMap((e) => ["LIFETIME", "DIRECT_RECRUIT"].map((kind) => ({ _id: `V3_TASK:${kind}:${e._id}`,
  domain: "V3", kind, eventId: e._id, status: "DONE" })));
const lifetimeSources = events.map((e) => ({ _id: `V3_L:${e._id}`, domain: "V3", eventId: e._id,
  amountFen: e.amountFen, ancestorMemberIds: e.ancestorMemberIds }));
const contributions = events.flatMap((e) => e.ancestorMemberIds.map((memberId) => ({ _id: `V3_L:${e._id}:${memberId}`,
  domain: "V3", memberId, eventId: e._id, receivedAt: e.receivedAt, amountFen: e.amountFen })));
const directQualifications = [{ _id: "V3_RECRUIT:child", domain: "V3", memberId: "child", referrerMemberId: "parent",
  eventId: "ORDER_RECEIVED:earlier", orderId: "earlier", packageCode: "PRINCIPAL", receivedAt: t1 }];
const input = { effectiveMonth: "2026-11", events, tasks, lifetimeSources, contributions, directQualifications };
assert.deepStrictEqual(verifyMonthlyPromotionSources(input), { effectiveMonth: "2026-11", effectiveAt: new Date("2026-10-31T16:00:00Z"),
  eventCount: 3, contributionCount: 6, qualifiedDirectCount: 1 });
const pending = structuredClone(input); pending.tasks[0].status = "PENDING";
assert.throws(() => verifyMonthlyPromotionSources(pending), /V3_MONTH_TASK_INCOMPLETE/);
const missing = structuredClone(input); missing.contributions.pop();
assert.throws(() => verifyMonthlyPromotionSources(missing), /V3_MONTH_L_CONTRIBUTION_INVALID/);
const duplicate = structuredClone(input); duplicate.contributions.push(duplicate.contributions[0]);
assert.throws(() => verifyMonthlyPromotionSources(duplicate), /V3_MONTH_L_CONTRIBUTION_INVALID/);
const mismatch = structuredClone(input); mismatch.directQualifications[0].eventId = "ORDER_RECEIVED:later";
assert.throws(() => verifyMonthlyPromotionSources(mismatch), /V3_MONTH_RECRUIT_INVALID/);
const cutoff = structuredClone(input); cutoff.events[0].receivedAt = new Date("2026-10-31T16:00:00Z");
assert.throws(() => verifyMonthlyPromotionSources(cutoff), /V3_MONTH_EVENT_OUTSIDE_CUTOFF/);
const invalidMask = structuredClone(input); invalidMask.events[2].performanceConfigSnapshot.directRecruitEligible = true;
assert.throws(() => verifyMonthlyPromotionSources(invalidMask), /V3_MONTH_EVENT_ELIGIBILITY_INVALID/);
const v2 = structuredClone(input); v2.events[0].domain = "V2";
assert.throws(() => verifyMonthlyPromotionSources(v2), /V3_MONTH_EVENT_INVALID/);
console.log("V3 monthly promotion source checks passed");
