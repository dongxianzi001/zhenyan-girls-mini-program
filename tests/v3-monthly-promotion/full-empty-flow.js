const assert = require("assert");
const { database } = require("../v3-weekly-source-scan/run");
const { runMonthlyPromotion } = require("../../cloudfunctions/shared/v3-monthly-promotion-coordinator");
const { assertV3GradeSettlementReady } = require("../../cloudfunctions/shared/v3-grade-settlement-gate");
const { closeFormalReceiptMonth } = require("../../cloudfunctions/shared/v3-formal-receipt-fence");
const started = new Date("2026-10-25T05:49:55.436Z"), received = new Date("2026-11-01T07:49:55.436Z");
const now = new Date("2026-11-10T11:00:00Z"), context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const members = ["buyer", "parent", "later"].map((userId) => ({ _id: `V3_MEMBER:${userId}`, domain: "V3", userId, identityLevel: "MEMBER", lifetimePerformanceFen: 0 }));
const identities = members.map((m) => ({ _id: `INITIAL_MEMBER:${m.userId}`, domain: "V3", userId: m.userId, memberId: m._id, type: "INITIAL_MEMBER", level: "MEMBER", createdAt: m.userId === "later" ? new Date("2026-11-01T08:54:20Z") : started, effectiveAt: m.userId === "later" ? new Date("2026-11-01T08:54:20Z") : started }));
const state = {
  v3MonthlyPromotionControl: [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", firstMonth: "2026-11", businessStartAt: started, receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true, lastCompletedMonth: null }],
  v3EconomicMembers: members, v3InitialMemberIdentities: identities,
  v3EconomicEvents: [{ _id: "ORDER_RECEIVED:o", domain: "V3", type: "ORDER_RECEIVED", orderId: "o", buyerMemberId: "V3_MEMBER:buyer", receivedAt: received, ancestorMemberIds: ["V3_MEMBER:parent"] }],
  v3ReferralRelations: [{ _id: "V3_RELATION:V3_MEMBER:buyer", domain: "V3", memberId: "V3_MEMBER:buyer", referrerMemberId: "V3_MEMBER:parent", sourceOrderId: "o", boundAt: received }],
  v3ReceiptMonths: [{ _id: "V3_RECEIPT_MONTH:2026-11", domain: "V3", month: "2026-11", status: "OPEN", revision: 1 }],
  v3ManualGradeGrants: [], v3ManualGrantMonths: [], v3GradeEvents: [], v3MonthlyPromotionRuns: [], v3MonthlyPromotionItems: [], wallets: [{ _id: "historical", availableFen: 123 }]
};
const db = database(state); db.serverDate = () => now;
async function main() {
  await assert.rejects(assertV3GradeSettlementReady({ db, at: received, runtimeContext: context }), { code: "V3_GRADE_MONTH_INCOMPLETE" });
  const result = await runMonthlyPromotion({ db, effectiveMonth: "2026-11", now, runtimeContext: context });
  assert.strictEqual(result.completed, true);
  assert.strictEqual(state.v3MonthlyPromotionRuns[0].status, "COMPLETE");
  assert.strictEqual(state.v3MonthlyPromotionRuns[0].planCount, 0);
  assert.strictEqual(state.v3MonthlyPromotionControl[0].lastCompletedMonth, "2026-11");
  assert.deepStrictEqual(state.v3EconomicMembers.map((m) => m.identityLevel), ["MEMBER", "MEMBER", "MEMBER"]);
  assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 123 }]);
  assert.strictEqual((await assertV3GradeSettlementReady({ db, at: received, runtimeContext: context })).ready, true);
  assert.strictEqual((await runMonthlyPromotion({ db, effectiveMonth: "2026-11", now, runtimeContext: context })).reason, "ALREADY_COMPLETE");
  await verifyFormalMonthStart();
  console.log("V3 empty monthly bootstrap and grade gate passed");
}

async function verifyFormalMonthStart() {
  const formal = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
  const firstInstant = new Date("2026-10-31T16:00:00Z");
  const runtimeContext = { namespace: "cloud1-d0gg4j781065160fc" };
  process.env.TCB_ENV = runtimeContext.namespace;
  delete process.env.SCF_NAMESPACE;
  process.env.V3_FORMAL_ORDER_RELEASE = process.env.V3_FORMAL_MONTHLY_RELEASE = "enabled";
  const state = {
    v3MonthlyPromotionControl: [{ ...formal, _id: "V3_PROMOTION_CONTROL", firstMonth: "2026-11",
      businessStartAt: firstInstant, receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true }],
    v3ReceiptMonths: [], v3ManualGradeGrants: [], v3ManualGrantMonths: [], v3MonthlyPromotionRuns: [], v3MonthlyPromotionItems: [],
    v3EconomicMembers: [], v3InitialMemberIdentities: [], v3EconomicEvents: [], v3ReferralRelations: [], v3GradeEvents: []
  };
  const db = database(state); db.serverDate = () => firstInstant;
  const args = { db, now: firstInstant, runtimeContext };
  await assert.rejects(closeFormalReceiptMonth({ ...args, month: "2026-09", expectedRevision: 0 }), { code: "V3_FORMAL_MONTH_CONTROL_NOT_READY" });
  await assert.rejects(closeFormalReceiptMonth({ ...args, month: "2026-10", expectedRevision: 1 }), { code: "V3_FORMAL_MONTH_CONTROL_NOT_READY" });
  const earlierReceipt = { ...formal, _id: "ORDER_RECEIVED:prelaunch", receivedAt: new Date(firstInstant.getTime() - 1) };
  state.v3EconomicEvents.push(earlierReceipt);
  state.v3ReceiptMonths.push({ ...formal, _id: "V3_RECEIPT_MONTH:2026-10", month: "2026-10", status: "OPEN", revision: 1 });
  const promotion = { ...args, effectiveMonth: "2026-11", formal: true };
  await assert.rejects(runMonthlyPromotion(promotion), { code: "V3_MONTH_EVENT_INVALID" });
  assert.strictEqual(state.v3ReceiptMonths[0].status, "OPEN");
  assert.strictEqual(state.v3ManualGrantMonths.length, 0);
  state.v3EconomicEvents.pop(); state.v3ReceiptMonths.pop();
  assert.strictEqual((await runMonthlyPromotion(promotion)).completed, true);
  assert.strictEqual(state.v3ReceiptMonths[0].month, "2026-10");
  assert.strictEqual(state.v3ReceiptMonths[0].revision, 0);
  assert.strictEqual(state.v3MonthlyPromotionRuns[0].planCount, 0);
  assert.strictEqual((await assertV3GradeSettlementReady({ db, at: firstInstant, runtimeContext, formal: true })).ready, true);
  assert.strictEqual((await runMonthlyPromotion(promotion)).reason, "ALREADY_COMPLETE");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
