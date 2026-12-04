const assert = require("assert");
const Module = require("module");
const records = {
  orders: [
    { _id: "v3", economicDomain: "V3", status: "PAID", orderNo: "v3", items: [] },
    { _id: "v2", status: "PAID", orderNo: "v2", items: [] },
    { _id: "pending", economicDomain: "V3", status: "PENDING_PAYMENT", orderNo: "pending", items: [] },
    { _id: "review", economicDomain: "V3", status: "PAYMENT_REVIEW", orderNo: "review", items: [] },
    { _id: "legacy-review", status: "PAYMENT_REVIEW", orderNo: "legacy-review", items: [] }
  ], products: [], systemSettings: []
};
const matches = (row, filter) => Object.entries(filter).every(([key, value]) => {
  const field = key.split(".").reduce((parent, part) => parent?.[part], row);
  if (value instanceof RegExp) return typeof field === "string" && value.test(field);
  if (value && value.lte instanceof Date) return field instanceof Date && field <= value.lte;
  return field === value;
});
const db = {
  command: { lte: (value) => ({ lte: value }), or: (...queries) => ({ or: queries }) },
  RegExp: function ({ regexp, options }) { return new RegExp(regexp, options); },
  collection(name) {
    let filter = {}, limit = Infinity, skip = 0;
    const rows = () => (records[name] || []).filter((row) => filter.or ? filter.or.some((q) => matches(row, q)) : matches(row, filter));
    const query = {
      where(value) { filter = value; return query; }, limit(value) { limit = value; return query; },
      skip(value) { skip = value; return query; }, orderBy() { return query; },
      async get() { return { data: rows().slice(skip, skip + limit) }; }, async count() { return { total: rows().length }; }
    };
    return query;
  }
};
const original = Module.prototype.require;
let api;
let adminAllowed = true;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db };
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: adminAllowed, identity: { uid: "admin" } }) };
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminOrderApi/index.js");
} finally { Module.prototype.require = original; }

async function verifyFormalList(shippedAt) {
  // The SDK and database are stubbed above. This only exercises trusted runtime gating.
  const namespace = "cloud1-d0gg4j781065160fc";
  const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_ORDER_RELEASE", "V3_FORMAL_PAYMENT_REVIEW"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.TCB_ENV = namespace;
    process.env.SCF_NAMESPACE = namespace;
    delete process.env.V3_FORMAL_ORDER_RELEASE;
    delete process.env.V3_FORMAL_PAYMENT_REVIEW;
    const list = (params = {}) => api.main({ action: "listOrders", ...params }, { namespace });
    assert.strictEqual((await list({ V3_FORMAL_ORDER_RELEASE: "enabled" })).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";

    const formal = { economicDomain: "V3", fundDomain: "FORMAL", isTestData: false };
    const addressSnapshot = { receiverName: "Same name", phone: "13000001234", detailAddress: "private address" };
    records.orders.push(
      { ...formal, _id: "formal-paid", orderNo: "same-formal", status: "PAID", addressSnapshot },
      { ...formal, _id: "formal-due", status: "SHIPPED", shippedAt },
      { ...formal, _id: "formal-recent", status: "SHIPPED", shippedAt: new Date() },
      { ...formal, _id: "formal-expired", status: "PENDING_PAYMENT", expiresAt: shippedAt },
      { ...formal, _id: "mixed", orderNo: "same-mixed", status: "PAID", isTestData: true, addressSnapshot },
      { ...formal, _id: "old-formal", orderNo: "same-old", status: "PAID", economicDomain: "V2", addressSnapshot }
    );
    adminAllowed = false;
    assert.strictEqual((await list()).code, "ADMIN_FORBIDDEN");
    adminAllowed = true;
    const originalOrders = structuredClone(records.orders);
    const orders = await list({ pageSize: 2, fundDomain: "TEST_SIMULATION" });
    assert.strictEqual(orders.data.formalOrder, true);
    assert.strictEqual(orders.data.total, 4);
    assert.strictEqual(orders.data.hasMore, true);
    assert.deepStrictEqual(orders.data.list.map((row) => row._id), ["formal-paid", "formal-due"]);
    for (const keyword of ["same", "00001234"]) {
      const found = await list({ keyword, status: "PAID" });
      assert.deepStrictEqual(found.data.list.map((row) => row._id), ["formal-paid"]);
      assert.strictEqual(found.data.list[0].maskedPhone, "130****1234");
      assert.strictEqual(found.data.list[0].addressSnapshot, undefined);
    }
    const pending = await list({ status: "PENDING_PAYMENT" });
    assert.deepStrictEqual(pending.data.list.map((row) => row._id), ["formal-expired"]);
    assert.strictEqual(pending.data.list[0].paymentExpired, true);
    const due = await list({ receiptDue: true });
    assert.deepStrictEqual(due.data.list.map((row) => row._id), ["formal-due"]);
    assert.strictEqual((await list({ economicDomain: "V2" })).code, "INVALID_REQUEST");
    assert.deepStrictEqual(records.orders, originalOrders);
  } finally {
    adminAllowed = true;
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function main() {
  const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  const stats = await api.main({ action: "getDashboardStats" }, context);
  assert.strictEqual(stats.data.orderCount, 5);
  assert.strictEqual(stats.data.actionableOrderDomain, "V3");
  assert.strictEqual(stats.data.paidCount, 1);
  assert.strictEqual(stats.data.pendingPaymentCount, 1);
  assert.strictEqual(stats.data.paymentReviewCount, 1);
  const current = await api.main({ action: "listOrders", economicDomain: "V3", status: "PAID" }, context);
  assert.strictEqual(current.data.economicDomain, "V3");
  assert.deepStrictEqual(current.data.list.map((row) => row._id), ["v3"]);
  const history = await api.main({ action: "listOrders", status: "PAID" }, context);
  assert.deepStrictEqual(history.data.list.map((row) => row._id), ["v3", "v2"]);
  const invalid = await api.main({ action: "listOrders", economicDomain: "V2" }, context);
  assert.strictEqual(invalid.code, "INVALID_REQUEST");
  const shippedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  records.orders.push({ _id: "shipped", economicDomain: "V3", status: "SHIPPED", orderNo: "shipped", items: [], shippedAt });
  const shipped = await api.main({ action: "listOrders", economicDomain: "V3", status: "SHIPPED" }, context);
  assert.strictEqual(shipped.data.list[0].shippedAt, shippedAt);
  assert.strictEqual(current.data.list[0].shippedAt, null);
  records.orders.push({ _id: "recent", economicDomain: "V3", status: "SHIPPED", items: [], shippedAt: new Date() });
  records.orders.push({ _id: "legacy-shipped", status: "SHIPPED", items: [], shippedAt });
  const due = await api.main({ action: "listOrders", receiptDue: true }, context);
  assert.strictEqual(due.data.receiptDue, true);
  assert.deepStrictEqual(due.data.list.map((row) => row._id), ["shipped"]);
  const invalidDue = await api.main({ action: "listOrders", receiptDue: true, status: "PAID" }, context);
  assert.strictEqual(invalidDue.code, "INVALID_REQUEST");
  await verifyFormalList(shippedAt);
  console.log("TEST dashboard compatibility and read-only formal V3 order listing passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
