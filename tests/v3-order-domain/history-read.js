const assert = require("assert");
const Module = require("module");

const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
let orders = [];
let writes = 0;
let changeDomainBeforeUpdate = false;
const db = {
  command: {},
  serverDate: () => new Date("2026-11-02T00:00:00Z"),
  async runTransaction(callback) { return { result: await callback({ collection: (name) => db.collection(name) }) }; },
  collection(name) {
    assert.strictEqual(name, "orders");
    let filter = {};
    const q = {
      where(value) { filter = value; return q; },
      limit() { return q; },
      async get() { return { data: structuredClone(orders.filter((row) => Object.entries(filter).every(([k, v]) => row[k] === v))) }; },
      async update({ data }) {
        if (changeDomainBeforeUpdate) orders[0].economicDomain = "V2";
        const matched = orders.filter((row) => Object.entries(filter).every(([k, v]) => row[k] === v));
        for (const row of matched) Object.assign(row, data);
        writes += matched.length;
        return { stats: { updated: matched.length } };
      }
    };
    return q;
  }
};
const original = Module.prototype.require;
let userApi, adminApi;
try {
  Module.prototype.require = function(name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db, getWXContext: () => ({ OPENID: "buyer" }) };
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: true, identity: { uid: "admin" } }) };
    return original.apply(this, arguments);
  };
  userApi = require("../../cloudfunctions/orderApi/index");
  adminApi = require("../../cloudfunctions/adminOrderApi/index");
} finally { Module.prototype.require = original; }

async function main() {
  for (const [api, action] of [[userApi, "getOrderDetail"], [adminApi, "getOrder"]]) {
    for (const domain of ["V2", undefined, "UNKNOWN"]) {
      orders = [{ _id: "o", openid: "buyer", economicDomain: domain, status: "PENDING_PAYMENT", expiresAt: new Date("2020-01-01") }];
      const before = structuredClone(orders);
      writes = 0;
      const result = await api.main({ action, orderId: "o" }, context);
      assert.strictEqual(result.success, true);
      assert.deepStrictEqual(orders, before);
      assert.strictEqual(writes, 0);
    }
    orders = [{ _id: "o", openid: "buyer", economicDomain: "V3", status: "PENDING_PAYMENT", expiresAt: new Date("2020-01-01") }];
    writes = 0;
    assert.strictEqual((await api.main({ action, orderId: "o" }, context)).data.order.status, "CLOSED");
    assert.strictEqual(writes, 1);
    orders[0].status = "PENDING_PAYMENT";
    changeDomainBeforeUpdate = true;
    writes = 0;
    assert.strictEqual((await api.main({ action, orderId: "o" }, context)).data.order.status, "PENDING_PAYMENT");
    assert.strictEqual(writes, 0);
    changeDomainBeforeUpdate = false;
  }
  for (const domain of ["V2", undefined, "UNKNOWN"]) {
    for (const [api, action, status, extra] of [
      [userApi, "cancelOrder", "PENDING_PAYMENT", {}],
      [userApi, "getPaymentInfo", "PENDING_PAYMENT", {}],
      [userApi, "submitPaymentDeclaration", "PENDING_PAYMENT", {}],
      [adminApi, "confirmPayment", "PAYMENT_REVIEW", {}],
      [adminApi, "rejectPaymentDeclaration", "PAYMENT_REVIEW", { reason: "测试" }],
      [adminApi, "approveRefund", "REFUND_REVIEW", {}],
      [adminApi, "rejectRefund", "REFUND_REVIEW", { remark: "测试" }],
      [adminApi, "confirmRefunded", "REFUND_PENDING", {}],
      [adminApi, "shipOrder", "PAID", { company: "测试", trackingNo: "TEST" }]
    ]) {
      orders = [{ _id: "o", openid: "buyer", economicDomain: domain, status }];
      const before = structuredClone(orders);
      writes = 0;
      const result = await api.main({ action, orderId: "o", ...extra }, context);
      assert.strictEqual(result.code, "HISTORICAL_ORDER_READ_ONLY", `${action} ${domain}`);
      assert.deepStrictEqual(orders, before);
      assert.strictEqual(writes, 0);
    }
  }
  for (const [action, status] of [["approveRefund", "REFUND_REVIEW"], ["rejectRefund", "REFUND_REVIEW"], ["confirmRefunded", "REFUND_PENDING"]]) {
    orders = [{ _id: "o", openid: "buyer", economicDomain: "V3", status, refundRequest: { amountFen: 45000 } }];
    const before = structuredClone(orders);
    writes = 0;
    const result = await adminApi.main({ action, orderId: "o", remark: "测试" }, context);
    assert.strictEqual(result.code, "V3_REFUND_POLICY_UNCONFIRMED", action);
    assert.deepStrictEqual(orders, before);
    assert.strictEqual(writes, 0);
  }
  console.log("History order reads preserve V2 and unclassified records");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
