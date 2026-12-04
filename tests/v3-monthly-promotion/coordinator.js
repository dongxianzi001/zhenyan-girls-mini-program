const assert = require("assert");
const { runMonthlyPromotion } = require("../../cloudfunctions/shared/v3-monthly-promotion-coordinator");
const cutoff = new Date("2026-10-31T16:00:00Z"); const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
function database(control) { return { collection(name) { let filter = {}; const c = { where(value) { filter = value; return c; }, limit() { return c; },
  async get() { const rows = name === "v3MonthlyPromotionControl" && control ? [control] : []; return { data: rows.filter((row) => row._id === filter._id) }; } }; return c; } }; }
async function main() {
  const control = { _id: "V3_PROMOTION_CONTROL", domain: "V3", firstMonth: "2026-10", businessStartAt: new Date("2026-09-30T16:00:00Z"),
    receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true, lastCompletedMonth: null };
  const args = { db: database(control), effectiveMonth: "2026-11", now: cutoff, runtimeContext: ctx };
  await assert.rejects(runMonthlyPromotion({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(runMonthlyPromotion({ ...args, now: new Date(cutoff.getTime() - 1) }), { code: "V3_MONTH_COORDINATOR_INVALID" });
  await assert.rejects(runMonthlyPromotion({ ...args, maxItems: 101 }), { code: "V3_MONTH_COORDINATOR_INVALID" });
  await assert.rejects(runMonthlyPromotion({ ...args, db: database(null) }), { code: "V3_MONTH_CONTROL_NOT_READY" });
  await assert.rejects(runMonthlyPromotion(args), { code: "V3_MONTH_PREDECESSOR_INCOMPLETE" });
  control.lastCompletedMonth = "2026-10"; control.activeMonth = "2026-12";
  await assert.rejects(runMonthlyPromotion(args), { code: "V3_MONTH_PREDECESSOR_INCOMPLETE" });
  // A historical receipt without its month fence must not be sealed as an empty month.
  control.activeMonth = null;
  let writes = 0;
  const historicalDb = { command: { gt: (v) => v }, collection(name) { let filter = {}; const q = {
    where(v) { filter = v; return q; }, orderBy() { return q; }, limit() { return q; },
    async get() { const rows = name === "v3MonthlyPromotionControl" ? [control] : name === "v3EconomicEvents"
      ? [{ _id: "ORDER_RECEIVED:old", domain: "V3", receivedAt: new Date("2026-10-15T00:00:00Z") }] : [];
      return { data: rows.filter((row) => !filter._id || row._id === filter._id) }; },
    async add() { writes++; }, doc() { return { async update() { writes++; } }; }
  }; return q; }, async runTransaction() { writes++; throw Error("unexpected write"); } };
  await assert.rejects(runMonthlyPromotion({ ...args, db: historicalDb }), { code: "V3_MONTH_RECEIPT_COUNT_MISMATCH" });
  assert.strictEqual(writes, 0);
  control.firstMonth = "2026-11"; control.businessStartAt = new Date("2026-10-31T16:00:00Z"); control.lastCompletedMonth = null;
  await assert.rejects(runMonthlyPromotion({ ...args, db: historicalDb, effectiveMonth: "2026-12", now: new Date("2026-11-30T16:00:00Z") }), { code: "V3_MONTH_PREDECESSOR_INCOMPLETE" });
  control.lastCompletedMonth = "2026-11";
  await assert.rejects(runMonthlyPromotion({ ...args, db: historicalDb, effectiveMonth: "2026-12", now: new Date("2026-11-30T16:00:00Z") }), { code: "V3_MONTH_RECEIPT_COUNT_MISMATCH" });
  assert.strictEqual(writes, 0);
  control.firstMonth = "2026-11"; control.businessStartAt = new Date("2026-10-25T00:00:00Z"); control.lastCompletedMonth = null;
  let grantWrites = 0;
  const missingGrantDb = { command: { gt: (v) => v }, collection(name) { let filter = {}; const q = {
    where(v) { filter = v; return q; }, orderBy() { return q; }, limit() { return q; },
    async get() { const rows = name === "v3MonthlyPromotionControl" ? [control] : name === "v3ManualGrantMonths"
      ? [{ _id: "V3_GRANT_MONTH:2026-11", domain: "V3", month: "2026-11", status: "OPEN", revision: 1 }] : [];
      return { data: rows.filter((row) => !filter._id || row._id === filter._id) }; },
    async add() { grantWrites++; }, doc() { return { async update() { grantWrites++; } }; }
  }; return q; }, async runTransaction() { grantWrites++; throw Error("unexpected write"); } };
  await assert.rejects(runMonthlyPromotion({ ...args, db: missingGrantDb }), { code: "V3_MONTH_GRANT_COUNT_MISMATCH" });
  assert.strictEqual(grantWrites, 0);
  console.log("V3 monthly coordinator tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
