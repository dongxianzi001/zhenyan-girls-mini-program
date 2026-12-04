const assert = require("assert");
const { gradeFixture } = require("../v3-weekly-real-grade-flow/run");
const { database } = require("../v3-weekly-source-scan/run");
const { previewSimulatedNationalMonth } = require("../../cloudfunctions/shared/v3-national-simulated-preview");
async function main() {
  const state = gradeFixture(), amount = 5040000, event = state.v3EconomicEvents[0], order = state.orders[0];
  event.amountFen = amount;
  Object.assign(order, { goodsAmountFen: amount, payAmountFen: amount, items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 112, subtotalFen: amount }] });
  Object.assign(state.v3SimulatedMarketSources[0], { amountFen: amount, month: "2026-10" });
  state.v3ReceiptMonths = [{ _id: "V3_RECEIPT_MONTH:2026-10", domain: "V3", month: "2026-10", status: "CLOSED", revision: 1, closedAt: new Date("2026-10-31T16:00:00Z") }];
  state.v3EconomicTasks.push({ _id: `V3_TASK:NATIONAL_SIMULATION:${event._id}`, domain: "V3", kind: "NATIONAL_SIMULATION", eventId: event._id, status: "DONE" });
  state.v3SimulatedNationalSales = [{ _id: `V3_SIM_N:${event._id}`, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId: event._id, orderId: order._id, month: "2026-10", amountFen: amount, receivedAt: event.receivedAt }];
  const args = { db: database(state), month: "2026-10", now: new Date("2026-11-01T00:00:00Z"), runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" } };
  const before = structuredClone(state);
  const result = await previewSimulatedNationalMonth(args);
  assert.strictEqual(result.salesFen, amount);
  assert.deepStrictEqual(result.members.map(({ memberId, level, monthlyPerformanceFen }) => [memberId, level, monthlyPerformanceFen]), [["V3_MEMBER:p", "CITY", amount]]);
  assert.deepStrictEqual(result.allocations.map(({ memberId, totalFen }) => [memberId, totalFen]), [["V3_MEMBER:p", 100800]]);
  assert.deepStrictEqual(state, before);
  state.v3MonthlyPromotionRuns[0].status = "APPLYING";
  await assert.rejects(previewSimulatedNationalMonth(args), { code: "V3_GRADE_MONTH_INCOMPLETE" });
  state.v3MonthlyPromotionRuns[0].status = "COMPLETE";
  state.v3ManualGradeGrants[0].targetLevel = "PROVINCE";
  await assert.rejects(previewSimulatedNationalMonth(args), { code: "V3_GRADE_HISTORY_UNVERIFIED" });
  assert.deepStrictEqual(state.wallets, [{ _id: "old", availableFen: 100 }]);
  console.log("V3 national simulation with real grade history passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
