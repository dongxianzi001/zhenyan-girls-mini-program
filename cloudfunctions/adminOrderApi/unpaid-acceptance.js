const { findFormalRow: find } = require("./_shared/v3-formal-direct-source");
const { isFormalOrder, isFormalOrderRuntime } = require("./_shared/v3-formal-order-runtime");
const { FORMAL_RECEIPT_SCOPE: fund, isFormalReceipt } = require("./_shared/v3-formal-receipt-fence");
const { weeklySettlementDate } = require("./_shared/v3-weekly-period");
const { receiptMonth } = require("./_shared/v3-receipt-month-fence");
const { runTransactionWithRetry } = require("./_shared/transaction-retry");

// Only this receipt has been reconciled and approved for exclusion by operations.
const orderId = "9361aeef1c36280bcb9c1f7f075a34b3";
const eventId = "ORDER_RECEIVED:" + orderId;
const auditId = "V3_UNPAID_ACCEPTANCE:" + orderId;
function conflict() {
  throw Object.assign(new Error("验收单或账期已变化，请重新核对"), { code: "V3_ACCEPTANCE_CONFLICT", isBusinessError: true });
}

async function registerUnpaidAcceptance({ db, operator, runtimeContext }) {
  if (!isFormalOrderRuntime(process.env, runtimeContext) || !operator) conflict();
  return recordExclusion(db, operator);
}

async function recordExclusion(db, operator) {
  const result = await runTransactionWithRetry(db, async tx => {
    const order = await find(tx, "orders", orderId);
    const event = await find(tx, "v3EconomicEvents", eventId);
    const source = await find(tx, "v3FormalTeamSources", "V3_FORMAL_TEAM_SOURCE:" + eventId);
    if (!isFormalOrder(order) || !String(order.orderNo).endsWith("284520") || order.status !== "RECEIVED"
      || order.payAmountFen !== 45000 || order.goodsAmountFen !== 45000 || !isFormalReceipt(event)
      || event.type !== "ORDER_RECEIVED" || event.orderId !== orderId || event.amountFen !== order.payAmountFen
      || !Array.isArray(event.ancestorMemberIds) || event.ancestorMemberIds.length !== 0
      || !isFormalReceipt(source) || source.eventId !== eventId || source.amountFen !== event.amountFen
      || !Array.isArray(source.recipients) || source.recipients.length !== 0) conflict();
    const week = weeklySettlementDate(event.receivedAt), month = receiptMonth(event.receivedAt);
    if (week !== source.week || month !== source.month) conflict();
    const existing = await find(tx, "adminAuditLogs", auditId);
    if (existing || event.economicExclusion || order.economicExclusion) {
      if (event.economicExclusion !== auditId || order.economicExclusion !== auditId || !isFormalReceipt(existing)
        || existing.action !== "CONFIRM_UNPAID_ACCEPTANCE" || existing.orderId !== orderId
        || existing.amountFen !== event.amountFen || !existing.operator || !(existing.createdAt instanceof Date)) conflict();
      return { created: false, auditId };
    }
    if (source.walletPostingStatus !== "PENDING") conflict();
    const fences = [["v3ReceiptWeeks", "V3_RECEIPT_WEEK:" + week], ["v3ReceiptMonths", "V3_RECEIPT_MONTH:" + month]];
    for (const [name, id] of fences) {
      const fence = await find(tx, name, id);
      if (!isFormalReceipt(fence) || fence.status !== "OPEN" || !Number.isSafeInteger(fence.revision) || fence.revision < 1) conflict();
    }
    for (const [name, where] of [
      ["v3LifetimeContributions", { eventId }], ["v3DirectRecruitQualifications", { eventId }],
      ["v3FormalSettlementItems", { sourceId: eventId }], ["v3FormalSettlementCredits", { sourceId: eventId }],
      ["v3FormalSettlementCredits", { orderEventId: eventId }], ["v3FormalSettlementRuns", { settlementDate: week }],
      ["v3FormalSettlementRuns", { month }], ["v3FormalWalletEntries", { creditId: "V3_FORMAL_CREDIT:V3_FORMAL_DIRECT:" + eventId }]
    ]) {
      if ((await tx.collection(name).where(where).limit(1).get()).data.length) conflict();
    }
    const at = db.serverDate();
    await tx.collection("adminAuditLogs").add({ data: { ...fund, _id: auditId, action: "CONFIRM_UNPAID_ACCEPTANCE",
      targetType: "ORDER", targetId: orderId, orderId, eventId, amountFen: event.amountFen, month, week,
      operator, operatorUserId: operator, createdAt: at, operationReason: "运营核实未实际打款，保留历史履约记录及库存" } });
    // Both closers write these fences. Preserve receipt counts while making a concurrent close conflict.
    for (const [name, id] of fences) await tx.collection(name).doc(id).update({ data: { updatedAt: at } });
    for (const [name, id] of [["orders", orderId], ["v3EconomicEvents", eventId]])
      await tx.collection(name).doc(id).update({ data: { economicExclusion: auditId } });
    return { created: true, auditId };
  }, { step: "register-unpaid-acceptance" });
  return result?.result ?? result;
}
module.exports = { orderId, registerUnpaidAcceptance, recordExclusion };
