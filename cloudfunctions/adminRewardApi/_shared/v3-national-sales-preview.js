// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { monthStart } = require("./v3-manual-grant");
const { followingMonth } = require("./v3-receipt-month-fence");
const { scanEvents } = require("./v3-weekly-source-scan");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }
function validControl(c, end) { return c && c.domain === "V3" && c.receiptWritersFenced === true && c.approvalWritersFenced === true
  && c.previousInstancesDrained === true && date(c.businessStartAt) && c.businessStartAt < end; }
function validFence(f, month, end, now) { return f && f.domain === "V3" && f.month === month && f.status === "CLOSED"
  && Number.isSafeInteger(f.revision) && f.revision >= 0 && date(f.closedAt) && f.closedAt >= end && f.closedAt <= now; }

// TEST-only N evidence preview. It does not determine M eligibility or allocate funds.
async function previewNationalSales({ db, month, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const start = monthStart(month), end = monthStart(followingMonth(month));
  if (!date(now) || now < end) fail("V3_N_MONTH_NOT_ENDED");
  const [control, fence] = await Promise.all([find(db, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL"), find(db, "v3ReceiptMonths", `V3_RECEIPT_MONTH:${month}`)]);
  if (!validControl(control, end)) fail("V3_N_CONTROL_NOT_READY");
  if (!validFence(fence, month, end, now)) fail("V3_N_MONTH_NOT_FENCED");
  const events = await scanEvents(db, { start, end, includeStart: true, includeEnd: false });
  if (events.length !== fence.revision) fail("V3_N_RECEIPT_COUNT_MISMATCH");
  let salesFen = 0;
  for (const event of events) {
    if (event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || event.baseline !== "V3-BUSINESS-BASELINE-20261031-REV2"
      || event._id !== `ORDER_RECEIVED:${event.orderId}` || !date(event.receivedAt) || event.receivedAt < control.businessStartAt
      || !Number.isSafeInteger(event.amountFen) || event.amountFen <= 0) fail("V3_N_EVENT_INVALID");
    const [order, sale, task] = await Promise.all([find(db, "orders", event.orderId), find(db, "v3SimulatedNationalSales", `V3_SIM_N:${event._id}`),
      find(db, "v3EconomicTasks", `V3_TASK:NATIONAL_SIMULATION:${event._id}`)]);
    if (!order || order.economicDomain !== "V3" || order.businessBaseline !== event.baseline || order.status !== "RECEIVED"
      || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId || order.goodsAmountFen !== event.amountFen
      || order.payAmountFen !== event.amountFen || order.freightFen !== 0 || !order.paymentReview || order.paymentReview.status !== "CONFIRMED"
      || !date(order.paidAt) || !date(order.shippedAt) || order.paidAt > order.shippedAt || !date(order.receivedAt)
      || order.receivedAt.getTime() !== event.receivedAt.getTime() || !isValidReceiptEvidence({ order, event })
      || (!isKnownPackageOrder(order, event) && !isConfiguredPackageOrder(order, event))) fail("V3_N_ORDER_INVALID");
    if (!task || task.domain !== "V3" || task.eventId !== event._id || task.kind !== "NATIONAL_SIMULATION" || task.status !== "DONE") fail("V3_N_TASK_INCOMPLETE");
    if (!sale || sale.domain !== "V3" || sale.fundDomain !== "TEST_SIMULATION" || sale.isTestData !== true || sale.eventId !== event._id
      || sale.orderId !== event.orderId || sale.month !== month || sale.amountFen !== event.amountFen
      || !date(sale.receivedAt) || sale.receivedAt.getTime() !== event.receivedAt.getTime()) fail("V3_N_SALE_INVALID");
    salesFen += event.amountFen;
    if (!Number.isSafeInteger(salesFen)) fail("V3_N_AMOUNT_OVERFLOW");
  }
  const [lastControl, lastFence] = await Promise.all([find(db, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL"), find(db, "v3ReceiptMonths", `V3_RECEIPT_MONTH:${month}`)]);
  if (!validControl(lastControl, end) || lastControl.businessStartAt.getTime() !== control.businessStartAt.getTime()
    || !validFence(lastFence, month, end, now) || lastFence.revision !== fence.revision || lastFence.closedAt.getTime() !== fence.closedAt.getTime()) fail("V3_N_FENCE_CHANGED");
  return { month, eventCount: events.length, salesFen, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "SALES_PREVIEW_ONLY" };
}
module.exports = { previewNationalSales };
