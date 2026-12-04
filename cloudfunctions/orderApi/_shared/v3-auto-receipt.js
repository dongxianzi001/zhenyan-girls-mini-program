// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isAutoReceiptDue } = require("./v3-receipt-due");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { bindV3ReferralAtReceipt } = require("./v3-referral-binding");
const { getV3AncestorIds } = require("./v3-referral-chain");
const { runTransactionWithRetry } = require("./transaction-retry");
const { isTestRuntime } = require("./test-runtime");
const { touchReceiptMonth } = require("./v3-receipt-month-fence");
const { touchReceiptWeeks } = require("./v3-receipt-week-fence");
const { isFormalOrderRuntime, isFormalOrder } = require("./v3-formal-order-runtime");
const { validFormalPaymentEvidence } = require("./v3-formal-payment");
const { FORMAL_RECEIPT_SCOPE, isFormalReceipt, touchFormalReceiptPeriods } = require("./v3-formal-receipt-fence");

const EVENTS = "v3EconomicEvents";
const TASKS = "v3EconomicTasks";
function fail(code) { const error = new Error(code); error.code = code; throw error; }
async function find(tx, collection, id) {
  const result = await tx.collection(collection).where({ _id: id }).limit(1).get();
  return result.data[0] || null;
}

// Internal task entry only. The caller supplies a trusted server clock, not event data.
async function autoReceiveV3Order({ db, orderId, now: fixedNow, runtimeContext = {}, actor = null, formal = false }) {
  if (formal ? !isFormalOrderRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (actor && (!["ADMIN", "MEMBER"].includes(actor.type) || typeof actor.id !== "string" || !actor.id.trim())) fail("V3_RECEIPT_ACTOR_INVALID");
  if (typeof orderId !== "string" || !orderId.trim() || orderId !== orderId.trim()
    || (fixedNow !== undefined && (!(fixedNow instanceof Date) || !Number.isFinite(fixedNow.getTime())))) fail("V3_RECEIPT_INVALID");
  const eventId = `ORDER_RECEIVED:${orderId}`;
  const requiredKinds = formal ? ["LIFETIME", "DIRECT_RECRUIT"] : ["LIFETIME", "DIRECT_RECRUIT", "DIRECT_SIMULATION", "NATIONAL_SIMULATION"];
  const fund = formal ? FORMAL_RECEIPT_SCOPE : {};
  const execute = async (tx) => {
    // A transaction retry must not use a time from before a competing
    // candidate commit. Explicit test/worker times remain fixed.
    const now = fixedNow === undefined ? new Date() : fixedNow;
    const order = await find(tx, "orders", orderId);
    if (!order || order.economicDomain !== "V3" || order.businessBaseline !== "V3-BUSINESS-BASELINE-20261031-REV2") fail("V3_RECEIPT_ORDER_INVALID");
    if (formal ? !isFormalOrder(order) : order.fundDomain === "FORMAL" || order.isTestData === false) fail("V3_RECEIPT_ORDER_INVALID");
    if (actor && actor.type === "MEMBER" && (typeof order.openid !== "string" || !order.openid || order.openid !== actor.id)) fail("V3_RECEIPT_FORBIDDEN");
    const existing = await find(tx, EVENTS, eventId);
    if (existing || order.status === "RECEIVED") {
      if (!existing || order.status !== "RECEIVED" || existing.domain !== "V3" || existing.orderId !== orderId
        || existing.buyerMemberId !== order.buyerMemberId || existing.buyerUserId !== order.buyerUserId
        || existing.amountFen !== order.goodsAmountFen || existing.baseline !== order.businessBaseline
        || !(existing.receivedAt instanceof Date) || !(order.receivedAt instanceof Date)
        || !Number.isFinite(existing.receivedAt.getTime()) || existing.receivedAt.getTime() !== order.receivedAt.getTime()
        || existing.type !== "ORDER_RECEIVED") fail("V3_RECEIPT_INCONSISTENT");
      if (formal ? !isFormalReceipt(existing) : existing.fundDomain === "FORMAL" || existing.isTestData === false) fail("V3_RECEIPT_INCONSISTENT");
      for (const kind of requiredKinds) {
        const task = await find(tx, TASKS, `V3_TASK:${kind}:${eventId}`);
        if (!task || task.domain !== "V3" || task.kind !== kind || task.eventId !== eventId
          || (formal ? !isFormalReceipt(task) : task.fundDomain === "FORMAL" || task.isTestData === false)
          || !["PENDING", "DONE"].includes(task.status)) fail("V3_RECEIPT_INCONSISTENT");
      }
      if (formal && existing.marketTaskRequired === true) {
        const marketTask = await find(tx, TASKS, `V3_TASK:MARKET_FORMAL:${eventId}`);
        if (!isFormalReceipt(marketTask) || marketTask.kind !== "MARKET_FORMAL" || marketTask.eventId !== eventId
          || !["PENDING", "DONE"].includes(marketTask.status)) fail("V3_RECEIPT_INCONSISTENT");
      } else if (!formal) {
        const marketTask = await find(tx, TASKS, `V3_TASK:MARKET_SIMULATION:${eventId}`);
        if ((existing.marketTaskRequired === true && !marketTask) || (marketTask && (marketTask.domain !== "V3"
          || marketTask.kind !== "MARKET_SIMULATION" || marketTask.eventId !== eventId || !["PENDING", "DONE"].includes(marketTask.status)))) fail("V3_RECEIPT_INCONSISTENT");
      }
      return { received: false, reason: "ALREADY_RECEIVED", eventId };
    }
    if (order.status !== "SHIPPED") fail("V3_RECEIPT_ORDER_INVALID");
    if (actor && actor.type === "MEMBER") {
      if (!(order.shippedAt instanceof Date) || !Number.isFinite(order.shippedAt.getTime()) || now < order.shippedAt) fail("V3_RECEIPT_INVALID");
    } else if (!isAutoReceiptDue({ status: order.status, shippedAt: order.shippedAt, now })) return { received: false, reason: "NOT_DUE" };
    if (!(order.paidAt instanceof Date) || !Number.isFinite(order.paidAt.getTime()) || order.paidAt.getTime() > order.shippedAt.getTime()
      || !order.paymentReview || order.paymentReview.status !== "CONFIRMED"
      || !Number.isSafeInteger(order.goodsAmountFen) || order.goodsAmountFen <= 0
      || order.freightFen !== 0 || order.payAmountFen !== order.goodsAmountFen
      || !Array.isArray(order.items) || !order.items.length) fail("V3_RECEIPT_PAYMENT_INVALID");
    if (formal) {
      const payment = await find(tx, "v3FormalPaymentEvidence", `V3_FORMAL_PAYMENT:${orderId}`);
      if (!validFormalPaymentEvidence(order, payment) || payment.confirmedAt > order.shippedAt) fail("V3_RECEIPT_PAYMENT_INVALID");
    }
    let amount = 0;
    for (const item of order.items) {
      if (!item || item.productType !== "PACKAGE" || !Number.isSafeInteger(item.priceFen) || item.priceFen <= 0
        || !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || !Number.isSafeInteger(item.subtotalFen)
        || item.priceFen * item.quantity !== item.subtotalFen) fail("V3_RECEIPT_PAYMENT_INVALID");
      amount += item.subtotalFen;
    }
    if (!Number.isSafeInteger(amount) || amount !== order.goodsAmountFen) fail("V3_RECEIPT_PAYMENT_INVALID");
    // Validate the immutable package evidence before binding a referrer or
    // recording a receipt: downstream economic tasks use the same contract.
    const evidence = { packageCode: order.packageCode, amountFen: amount,
      rewardConfigSnapshot: order.rewardConfigSnapshot, performanceConfigSnapshot: order.performanceConfigSnapshot };
    const known = isKnownPackageOrder(order, evidence);
    const configured = !known && isConfiguredPackageOrder(order, evidence);
    const performance = order.performanceConfigSnapshot;
    if ((!known && !configured) || (known && (!order.rewardConfigSnapshot || order.rewardConfigSnapshot.directEligible !== true
      || !performance || performance.teamPerformanceEligible !== true || performance.agentUpgradeEligible !== true
      || performance.directRecruitEligible !== ["PRINCIPAL", "PARTNER"].includes(order.packageCode)))) {
      fail("V3_RECEIPT_PACKAGE_INVALID");
    }
    if (formal) await touchFormalReceiptPeriods({ transaction: tx, db, now });
    else {
      await touchReceiptMonth({ transaction: tx, db, now });
      await touchReceiptWeeks({ transaction: tx, db, now });
    }
    const receipt = Object.assign({}, order, { status: "RECEIVED", receivedAt: now });
    const binding = await bindV3ReferralAtReceipt({ transaction: tx, db, orderId, receiptOrder: receipt, formal });
    const ancestors = binding.referrerMemberId
      ? [binding.referrerMemberId, ...await getV3AncestorIds(tx, binding.referrerMemberId, formal)] : [];
    if (ancestors.includes(order.buyerMemberId) || new Set(ancestors).size !== ancestors.length) fail("V3_REFERRAL_CYCLE");
    const receiptTrigger = actor && actor.type === "MEMBER" ? "MEMBER" : actor ? "ADMIN_RETRY" : "INTERNAL_TASK";
    const updated = await tx.collection("orders").doc(orderId).update({ data: { status: "RECEIVED", receivedAt: now, receiptTrigger, updatedAt: db.serverDate() } });
    if (updated?.stats && updated.stats.updated !== 1) fail("V3_RECEIPT_INCONSISTENT");
    await tx.collection(EVENTS).add({ data: { ...fund, _id: eventId, domain: "V3", type: "ORDER_RECEIVED", orderId,
      buyerMemberId: order.buyerMemberId, buyerUserId: order.buyerUserId, ancestorMemberIds: ancestors,
      amountFen: amount, receivedAt: now, baseline: order.businessBaseline,
      packageCode: String(order.packageCode || ""),
      performanceConfigSnapshot: order.performanceConfigSnapshot || null,
      rewardConfigSnapshot: order.rewardConfigSnapshot || null,
      processingStatus: "PENDING", marketTaskRequired: true, receiptTrigger,
      operatorId: actor && actor.type === "ADMIN" ? actor.id : "", createdAt: db.serverDate() } });
    for (const kind of [...requiredKinds, formal ? "MARKET_FORMAL" : "MARKET_SIMULATION"]) {
      await tx.collection(TASKS).add({ data: { ...fund, _id: `V3_TASK:${kind}:${eventId}`, domain: "V3", kind, eventId,
        status: "PENDING", attempts: 0, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
    }
    return { received: true, eventId };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-auto-receipt" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-auto-receipt-recheck" });
  }
  return result.result || result;
}
module.exports = { EVENTS, TASKS, autoReceiveV3Order };
