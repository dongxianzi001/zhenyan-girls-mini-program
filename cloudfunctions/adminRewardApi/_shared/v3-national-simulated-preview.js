// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { monthStart } = require("./v3-manual-grant");
const { followingMonth } = require("./v3-receipt-month-fence");
const { scanEvents } = require("./v3-weekly-source-scan");
const { resolveV3GradesAt } = require("./v3-grade-history");
const { eligiblePurchaseMarkets } = require("./v3-simulated-markets");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const { allocateNationalDividend } = require("./v3-national-dividend");

const BASELINE = "V3-BUSINESS-BASELINE-20261031-REV2";
const validDate = (value) => value instanceof Date && Number.isFinite(value.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, collection, id) { return (await db.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null; }
function validControl(control, end) {
  return control && control.domain === "V3" && control.receiptWritersFenced === true && control.approvalWritersFenced === true
    && control.previousInstancesDrained === true && validDate(control.businessStartAt) && control.businessStartAt < end;
}
function validFence(fence, month, end) {
  return fence && fence._id === `V3_RECEIPT_MONTH:${month}` && fence.domain === "V3" && fence.month === month
    && fence.status === "CLOSED" && Number.isSafeInteger(fence.revision) && fence.revision >= 0
    && validDate(fence.closedAt) && fence.closedAt >= end;
}

// Read-only TEST preview; a closed fence is meaningful only after all receipt
// writers are fenced and older instances are drained. Never posts rewards.
async function previewSimulatedNationalMonth({ db, month, now = new Date(), runtimeContext = {}, includeSources = false }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const start = monthStart(month), end = monthStart(followingMonth(month));
  if (!validDate(now) || now < end) fail("V3_N_MONTH_NOT_ENDED");
  const control = await find(db, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
  const fence = await find(db, "v3ReceiptMonths", `V3_RECEIPT_MONTH:${month}`);
  if (!validControl(control, end)) fail("V3_N_CONTROL_NOT_READY");
  if (!validFence(fence, month, end) || fence.closedAt > now) fail("V3_N_MONTH_NOT_FENCED");
  const events = await scanEvents(db, { start, end, includeStart: true, includeEnd: false });
  if (events.length !== fence.revision) fail("V3_N_RECEIPT_COUNT_MISMATCH");
  let salesFen = 0;
  const members = new Map();
  const sources = [];
  for (const event of events) {
    if (event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || event.baseline !== BASELINE
      || event._id !== `ORDER_RECEIVED:${event.orderId}` || !validDate(event.receivedAt) || event.receivedAt < control.businessStartAt
      || !Number.isSafeInteger(event.amountFen) || event.amountFen <= 0 || !Array.isArray(event.ancestorMemberIds)
      || event.ancestorMemberIds.includes(event.buyerMemberId) || new Set(event.ancestorMemberIds).size !== event.ancestorMemberIds.length) fail("V3_N_EVENT_INVALID");
    const [order, sale, market, nationalTask, marketTask] = await Promise.all([
      find(db, "orders", event.orderId), find(db, "v3SimulatedNationalSales", `V3_SIM_N:${event._id}`),
      find(db, "v3SimulatedMarketSources", `V3_SIM_MARKETS:${event._id}`),
      find(db, "v3EconomicTasks", `V3_TASK:NATIONAL_SIMULATION:${event._id}`),
      find(db, "v3EconomicTasks", `V3_TASK:MARKET_SIMULATION:${event._id}`)
    ]);
    if (!order || order.economicDomain !== "V3" || order.businessBaseline !== BASELINE || order.status !== "RECEIVED"
      || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId || order.goodsAmountFen !== event.amountFen
      || order.payAmountFen !== event.amountFen || order.freightFen !== 0 || !order.paymentReview || order.paymentReview.status !== "CONFIRMED"
      || !validDate(order.paidAt) || !validDate(order.shippedAt) || order.paidAt > order.shippedAt || !validDate(order.receivedAt)
      || order.receivedAt.getTime() !== event.receivedAt.getTime() || !isValidReceiptEvidence({ order, event })
      || (!isKnownPackageOrder(order, event) && !isConfiguredPackageOrder(order, event))
      || !event.performanceConfigSnapshot || typeof event.performanceConfigSnapshot.teamPerformanceEligible !== "boolean"
      || !order.performanceConfigSnapshot || order.performanceConfigSnapshot.teamPerformanceEligible !== event.performanceConfigSnapshot.teamPerformanceEligible
      || (isKnownPackageOrder(order, event) && !event.performanceConfigSnapshot.teamPerformanceEligible)) fail("V3_N_ORDER_INVALID");
    for (const [task, kind] of [[nationalTask, "NATIONAL_SIMULATION"], [marketTask, "MARKET_SIMULATION"]]) {
      if (!task || task.domain !== "V3" || task.kind !== kind || task.eventId !== event._id || task.status !== "DONE") fail("V3_N_TASK_INCOMPLETE");
    }
    if (!sale || sale.domain !== "V3" || sale.fundDomain !== "TEST_SIMULATION" || sale.isTestData !== true
      || sale.eventId !== event._id || sale.orderId !== event.orderId || sale.month !== month || sale.amountFen !== event.amountFen
      || !validDate(sale.receivedAt) || sale.receivedAt.getTime() !== event.receivedAt.getTime()) fail("V3_N_SALE_INVALID");
    const grades = event.performanceConfigSnapshot.teamPerformanceEligible
      ? await resolveV3GradesAt({ db, memberIds: [event.buyerMemberId, ...event.ancestorMemberIds], at: event.receivedAt, runtimeContext }) : [];
    const recipients = eligiblePurchaseMarkets(grades);
    if (!market || market.domain !== "V3" || market.fundDomain !== "TEST_SIMULATION" || market.isTestData !== true
      || market.eventId !== event._id || market.orderId !== event.orderId || market.buyerMemberId !== event.buyerMemberId
      || market.month !== month || market.amountFen !== event.amountFen || market.teamRewardsRequired !== true || !validDate(market.receivedAt)
      || market.receivedAt.getTime() !== event.receivedAt.getTime() || JSON.stringify(market.recipients) !== JSON.stringify(recipients)) fail("V3_N_MARKET_INVALID");
    if (includeSources) sources.push({ orderId: event.orderId, receivedAt: event.receivedAt, amountFen: event.amountFen,
      marketMemberIds: recipients.filter(({ level }) => level === "CITY" || level === "PROVINCE").map(({ memberId }) => memberId) });
    salesFen += event.amountFen;
    if (!Number.isSafeInteger(salesFen)) fail("V3_N_AMOUNT_OVERFLOW");
    for (const recipient of recipients) {
      if (!["CITY", "PROVINCE"].includes(recipient.level)) continue;
      const entry = members.get(recipient.memberId) || { memberId: recipient.memberId, level: recipient.level, monthlyPerformanceFen: 0 };
      if (entry.level !== recipient.level) fail("V3_N_LEVEL_INCONSISTENT");
      entry.monthlyPerformanceFen += event.amountFen;
      if (!Number.isSafeInteger(entry.monthlyPerformanceFen)) fail("V3_N_AMOUNT_OVERFLOW");
      members.set(recipient.memberId, entry);
    }
  }
  const [lastFence, lastControl] = await Promise.all([find(db, "v3ReceiptMonths", `V3_RECEIPT_MONTH:${month}`), find(db, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL")]);
  if (!validFence(lastFence, month, end) || lastFence.closedAt > now || lastFence.revision !== fence.revision || lastFence.closedAt.getTime() !== fence.closedAt.getTime()
    || !validControl(lastControl, end) || lastControl.businessStartAt.getTime() !== control.businessStartAt.getTime()) fail("V3_N_FENCE_CHANGED");
  return { month, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventCount: events.length, salesFen,
    members: [...members.values()].sort((a, b) => a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0),
    ...(includeSources ? { sources } : {}), ...allocateNationalDividend(salesFen, [...members.values()]) };
}
module.exports = { previewSimulatedNationalMonth };
