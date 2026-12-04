// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const SOURCES = "v3SimulatedNationalSales";
function fail(code) { const error = new Error(code); error.code = code; throw error; }
async function find(tx, name, id) { return (await tx.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }
function monthInShanghai(date) { return new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 7); }

// National N is one sales fact per receipt, never a sum over agent markets.
async function recordV3SimulatedNationalSale({ db, eventId, runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (typeof eventId !== "string" || !eventId.startsWith("ORDER_RECEIVED:") || eventId.length <= 15) fail("V3_N_SOURCE_INVALID");
  const execute = async (tx) => {
    const event = await find(tx, "v3EconomicEvents", eventId);
    if (!event || event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || eventId !== `ORDER_RECEIVED:${event.orderId}`
      || event.baseline !== "V3-BUSINESS-BASELINE-20261031-REV2" || !(event.receivedAt instanceof Date)
      || !Number.isFinite(event.receivedAt.getTime())) fail("V3_N_SOURCE_INVALID");
    const order = await find(tx, "orders", event.orderId);
    if (!order || order.economicDomain !== "V3" || order.businessBaseline !== event.baseline || order.status !== "RECEIVED"
      || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId
      || !order.paymentReview || order.paymentReview.status !== "CONFIRMED" || order.goodsAmountFen !== event.amountFen
      || order.payAmountFen !== event.amountFen || order.freightFen !== 0 || !(order.receivedAt instanceof Date)
      || !(order.paidAt instanceof Date) || !Number.isFinite(order.paidAt.getTime())
      || !(order.shippedAt instanceof Date) || !Number.isFinite(order.shippedAt.getTime()) || order.paidAt > order.shippedAt
      || order.receivedAt.getTime() !== event.receivedAt.getTime()
      || !isValidReceiptEvidence({ order, event })) fail("V3_N_SOURCE_INVALID");
    if (!isKnownPackageOrder(order, event) && !isConfiguredPackageOrder(order, event)) fail("V3_N_ELIGIBILITY_UNCONFIRMED");
    const id = `V3_SIM_N:${eventId}`;
    const month = monthInShanghai(event.receivedAt);
    const existing = await find(tx, SOURCES, id);
    if (existing) {
      if (existing.domain !== "V3" || existing.fundDomain !== "TEST_SIMULATION" || existing.isTestData !== true
        || existing.eventId !== eventId || existing.orderId !== event.orderId || existing.month !== month
        || existing.amountFen !== event.amountFen || !(existing.receivedAt instanceof Date)
        || existing.receivedAt.getTime() !== event.receivedAt.getTime()) fail("V3_N_SOURCE_INCONSISTENT");
      return { created: false, reason: "ALREADY_PROCESSED", month };
    }
    await tx.collection(SOURCES).add({ data: { _id: id, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
      eventId, orderId: event.orderId, amountFen: event.amountFen, receivedAt: event.receivedAt, month, createdAt: db.serverDate() } });
    return { created: true, month, amountFen: event.amountFen };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-national-sales" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-national-sales-recheck" });
  }
  return result.result || result;
}
module.exports = { SOURCES, recordV3SimulatedNationalSale };
