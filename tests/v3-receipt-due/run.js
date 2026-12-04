const assert = require("assert");
const { AUTO_RECEIPT_DELAY_MS, isAutoReceiptDue } = require("../../cloudfunctions/shared/v3-receipt-due");

const shippedAt = new Date("2026-10-25T04:00:00.000Z");
const dueAt = shippedAt.getTime() + AUTO_RECEIPT_DELAY_MS;
assert.strictEqual(isAutoReceiptDue({ status: "SHIPPED", shippedAt, now: new Date(dueAt - 1) }), false);
assert.strictEqual(isAutoReceiptDue({ status: "SHIPPED", shippedAt, now: new Date(dueAt) }), true);
assert.strictEqual(isAutoReceiptDue({ status: "SHIPPED", shippedAt, now: new Date(dueAt + 1) }), true);
assert.strictEqual(isAutoReceiptDue({ status: "RECEIVED", shippedAt, now: new Date(dueAt) }), false);
assert.throws(() => isAutoReceiptDue({ status: "SHIPPED", shippedAt: null, now: new Date() }), RangeError);
assert.throws(() => isAutoReceiptDue({ status: "SHIPPED", shippedAt, now: new Date("invalid") }), RangeError);
console.log("V3 auto receipt due tests passed");
