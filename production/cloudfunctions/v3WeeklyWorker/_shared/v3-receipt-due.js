// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const AUTO_RECEIPT_DELAY_MS = 7 * 24 * 60 * 60 * 1000;

// Both timestamps must come from trusted server-side sources. Scheduling,
// exception handling and the receipt transaction are handled separately.
function isAutoReceiptDue({ status, shippedAt, now }) {
  if (status !== "SHIPPED") return false;
  if (!(shippedAt instanceof Date) || !Number.isFinite(shippedAt.getTime())
    || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new RangeError("INVALID_RECEIPT_TIMESTAMP");
  }
  return now.getTime() - shippedAt.getTime() >= AUTO_RECEIPT_DELAY_MS;
}

// Earlier receipt is accepted only when both server-written records agree.
// Legacy events without a trigger retain the seven-day requirement.
function isValidReceiptEvidence({ order, event }) {
  if (!order || !event || order.status !== "RECEIVED" || event.type !== "ORDER_RECEIVED"
    || event.orderId !== order._id || event._id !== `ORDER_RECEIVED:${order._id}`
    || !(order.shippedAt instanceof Date) || !Number.isFinite(order.shippedAt.getTime())
    || !(order.receivedAt instanceof Date) || !Number.isFinite(order.receivedAt.getTime())
    || !(event.receivedAt instanceof Date) || !Number.isFinite(event.receivedAt.getTime())
    || event.receivedAt.getTime() !== order.receivedAt.getTime()
    || order.receivedAt < order.shippedAt) return false;
  if (order.receiptTrigger === "MEMBER" || event.receiptTrigger === "MEMBER") {
    return order.receiptTrigger === "MEMBER" && event.receiptTrigger === "MEMBER";
  }
  return isAutoReceiptDue({ status: "SHIPPED", shippedAt: order.shippedAt, now: order.receivedAt });
}

module.exports = { AUTO_RECEIPT_DELAY_MS, isAutoReceiptDue, isValidReceiptEvidence };
