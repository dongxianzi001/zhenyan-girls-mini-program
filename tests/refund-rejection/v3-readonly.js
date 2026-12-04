const assert = require("assert");
const Module = require("module");

const historical = {
  _id: "legacy-order", openid: "owner", status: "REFUNDED",
  refundRequest: { reason: "historical reason", amountFen: 12345 },
  refundReview: { status: "COMPLETED", remark: "historical review" }
};
const v3 = { _id: "v3-order", openid: "owner", economicDomain: "V3", status: "PAID" };
let writes = 0;
let identity = "owner";
let admin = true;
const db = {
  command: { lte: (value) => value, set: (value) => value },
  collection(name) {
    return {
      where(query) {
        return { limit() { return { async get() {
          if (name === "orders") return { data: [historical, v3].filter((row) => row._id === query._id) };
          return { data: [] };
        } }; } };
      },
      doc() { return { update() { writes++; throw new Error("unexpected write"); } }; },
      add() { writes++; throw new Error("unexpected write"); }
    };
  },
  runTransaction() { writes++; throw new Error("unexpected transaction"); }
};
const cloud = { DYNAMIC_CURRENT_ENV: "test", init() {}, database: () => db, getWXContext: () => ({ OPENID: identity }) };
const adminIdentity = { isAdmin: async () => ({ isAdmin: admin, identity: { uid: "admin" } }) };
const originalRequire = Module.prototype.require;
let orderApi, adminApi;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return cloud;
    if (name === "./adminIdentity") return adminIdentity;
    return originalRequire.apply(this, arguments);
  };
  orderApi = require("../../cloudfunctions/orderApi/index");
  adminApi = require("../../cloudfunctions/adminOrderApi/index");
} finally { Module.prototype.require = originalRequire; }

async function main() {
  const previous = process.env.TCB_ENV;
  const namespace = process.env.SCF_NAMESPACE;
  try {
    process.env.TCB_ENV = "zhenyan-test-d2grtc0azb3718b06";
    delete process.env.SCF_NAMESPACE;
    assert.strictEqual((await orderApi.main({ action: "requestRefund", orderId: v3._id })).code, "REFUND_APPLICATION_DISABLED");
    const detail = await orderApi.main({ action: "getOrderDetail", orderId: historical._id });
    assert.strictEqual(detail.success, true);
    assert.deepStrictEqual(detail.data.order, historical);
    identity = "other";
    assert.strictEqual((await orderApi.main({ action: "getOrderDetail", orderId: historical._id })).code, "ORDER_FORBIDDEN");
    const adminDetail = await adminApi.main({ action: "getOrder", orderId: historical._id });
    assert.strictEqual(adminDetail.success, true);
    assert.deepStrictEqual(adminDetail.data.order, historical);
    admin = false;
    assert.strictEqual((await adminApi.main({ action: "getOrder", orderId: historical._id })).code, "ADMIN_FORBIDDEN");
    admin = true;
    for (const action of ["approveRefund", "rejectRefund", "confirmRefunded"]) {
      assert.strictEqual((await adminApi.main({ action, orderId: historical._id })).code, "HISTORICAL_ORDER_READ_ONLY");
      assert.strictEqual((await adminApi.main({ action, orderId: v3._id })).code, "V3_REFUND_POLICY_UNCONFIRMED");
      admin = false;
      assert.strictEqual((await adminApi.main({ action, orderId: v3._id })).code, "ADMIN_FORBIDDEN");
      admin = true;
    }
    assert.strictEqual(writes, 0);
    console.log("V3 refund disabled and historical order read-only checks passed");
  } finally {
    if (previous === undefined) delete process.env.TCB_ENV; else process.env.TCB_ENV = previous;
    if (namespace === undefined) delete process.env.SCF_NAMESPACE; else process.env.SCF_NAMESPACE = namespace;
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
