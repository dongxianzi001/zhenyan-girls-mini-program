const assert = require("assert");
const { fixture, database } = require("../v3-weekly-source-scan/run");
const { previewNationalSales } = require("../../cloudfunctions/shared/v3-national-sales-preview");
async function main() {
  const state = fixture(), event = state.v3EconomicEvents[0];
  state.v3MonthlyPromotionControl = [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", receiptWritersFenced: true,
    approvalWritersFenced: true, previousInstancesDrained: true, businessStartAt: new Date("2026-10-01T00:00:00Z") }];
  state.v3ReceiptMonths = [{ _id: "V3_RECEIPT_MONTH:2026-10", domain: "V3", month: "2026-10", status: "CLOSED", revision: 1, closedAt: new Date("2026-11-01T00:00:00Z") }];
  state.v3EconomicTasks.push({ _id: `V3_TASK:NATIONAL_SIMULATION:${event._id}`, domain: "V3", eventId: event._id, kind: "NATIONAL_SIMULATION", status: "DONE" });
  state.v3EconomicTasks[1].status = "PENDING";
  state.v3SimulatedMarketSources = [];
  state.v3SimulatedNationalSales = [{ _id: `V3_SIM_N:${event._id}`, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
    eventId: event._id, orderId: event.orderId, month: "2026-10", amountFen: event.amountFen, receivedAt: event.receivedAt }];
  const before = structuredClone(state), args = { db: database(state), month: "2026-10", now: new Date("2026-11-02T00:00:00Z"),
    runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" } };
  const result = await previewNationalSales(args);
  assert.strictEqual(result.salesFen, 45000); assert.strictEqual(result.eventCount, 1);
  assert.strictEqual(result.status, "SALES_PREVIEW_ONLY"); assert.deepStrictEqual(state, before);
  state.v3SimulatedNationalSales[0].fundDomain = "FORMAL";
  await assert.rejects(previewNationalSales(args), { code: "V3_N_SALE_INVALID" });
  await assert.rejects(previewNationalSales({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  console.log("National sales preview is independent of market tasks");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
