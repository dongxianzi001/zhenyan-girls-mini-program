const assert = require('assert');
const { toViewOrder } = require('../../miniprogram/services/order');
const fields = ['createdAt', 'paidAt', 'refundedAt', 'shippedAt', 'receivedAt', 'closedAt'];
for (const value of [null, undefined, '']) {
  const input = Object.fromEntries(fields.map(field => [field, value]));
  input.paymentDeclaration = { declaredAt: value };
  input.refundRequest = { requestedAt: value };
  const order = toViewOrder(input);
  for (const field of fields) assert.strictEqual(order[`${field}Text`], '', `${field} with ${String(value)}`);
  assert.strictEqual(order.paymentDeclaredAtText, '');
  assert.strictEqual(order.refundRequestedAtText, '');
}
const actual = toViewOrder({ receivedAt: new Date(2026, 10, 7, 12, 34, 56) });
assert.strictEqual(actual.receivedAtText, '2026-11-07 12:34:56');
console.log('Order view hides missing dates and formats valid dates');