const assert = require("assert");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const orderConstants = require(path.join(ROOT, "cloudfunctions", "orderApi", "constants"));
const adminConstants = require(path.join(ROOT, "cloudfunctions", "adminOrderApi", "constants"));
const orderApiSource = require("fs").readFileSync(path.join(ROOT, "cloudfunctions", "orderApi", "index.js"), "utf8");
const adminOrderApiSource = require("fs").readFileSync(path.join(ROOT, "cloudfunctions", "adminOrderApi", "index.js"), "utf8");

function expectAllowed(from, to) {
  assert.strictEqual(orderConstants.canTransition(from, to), true, `${from} should allow ${to}`);
  assert.strictEqual(adminConstants.canTransition(from, to), true, `admin ${from} should allow ${to}`);
}

function expectDenied(from, to) {
  assert.strictEqual(orderConstants.canTransition(from, to), false, `${from} must reject ${to}`);
  assert.strictEqual(adminConstants.canTransition(from, to), false, `admin ${from} must reject ${to}`);
}

const cases = [
  ["submitted orders require payment review", () => {
    expectAllowed("PENDING_PAYMENT", "PAYMENT_REVIEW");
    expectDenied("PENDING_PAYMENT", "PAID");
  }],
  ["payment review can be returned or confirmed", () => {
    expectAllowed("PAYMENT_REVIEW", "PENDING_PAYMENT");
    expectAllowed("PAYMENT_REVIEW", "PAID");
    expectDenied("PAYMENT_REVIEW", "SHIPPED");
  }],
  ["refund review blocks shipment", () => {
    expectAllowed("PAID", "REFUND_REVIEW");
    expectAllowed("PAID", "SHIPPED");
    expectAllowed("REFUND_REVIEW", "PAID");
    expectAllowed("REFUND_REVIEW", "REFUND_PENDING");
    expectDenied("REFUND_REVIEW", "SHIPPED");
  }],
  ["refund completion is terminal", () => {
    expectAllowed("REFUND_PENDING", "REFUNDED");
    expectDenied("REFUND_PENDING", "SHIPPED");
    expectDenied("REFUNDED", "SHIPPED");
    expectDenied("REFUNDED", "RECEIVED");
  }],
  ["only shipped orders can become received", () => {
    expectAllowed("SHIPPED", "RECEIVED");
    expectDenied("PAID", "RECEIVED");
    expectDenied("REFUNDED", "RECEIVED");
  }],
  ["payment defers referral and receipt uses the V3 transaction", () => {
    assert.match(orderApiSource, /status:\s*ORDER_STATUS\.PENDING_PAYMENT/);
    assert.match(orderApiSource, /ORDER_STATUS\.PENDING_PAYMENT,\s*\n\s*ORDER_STATUS\.PAYMENT_REVIEW/);
    assert.match(adminOrderApiSource, /order\.status !== ORDER_STATUS\.PAYMENT_REVIEW/);
    assert.match(adminOrderApiSource, /reason:\s*"PENDING_RECEIPT"/);
    assert.match(orderApiSource, /autoReceiveV3Order\(\{ db, orderId, runtimeContext: context, formal, actor: \{ type: "MEMBER", id: openid \} \}\)/);
  }]
];

let passed = 0;
for (const [name, run] of cases) {
  try {
    run();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}
console.log(`Order state machine: ${passed}/${cases.length} passed`);
