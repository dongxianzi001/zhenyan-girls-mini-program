const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const vm = require("node:vm");

const entry = require.resolve("../../cloudfunctions/adminOrderApi/index.js");
const localRequire = createRequire(entry);
const namespace = "cloud1-d0gg4j781065160fc";
const runtime = { TCB_ENV: namespace, V3_FORMAL_ORDER_RELEASE: "enabled" };
const old = { _id: "old", orderNo: "old-1", status: "REFUNDED", createdAt: new Date("2026-09-01"),
  addressSnapshot: { phone: "13800007890", detailAddress: "fixture street", city: "fixture city" },
  refundRequest: { amountFen: 995000, reason: "申请原因", contact: "13800007890" },
  refundReview: { status: "COMPLETED", remark: "审核记录", refundedAt: new Date("2026-09-03") },
  paymentDeclaration: { proofImage: "private fixture" }, items: [{ name: "历史套餐", priceFen: 995000 }] };
const orders = [
  old,
  { ...old, _id: "pre-v3", orderNo: "old-2", economicDomain: "V2", isTestData: false, status: "REFUNDING" },
  { ...old, _id: "simulated", isTestData: true },
  { ...old, _id: "test-fund", fundDomain: "TEST_SIMULATION" },
  { ...old, _id: "mismatched-fund", fundDomain: "FORMAL" },
  { ...old, _id: "formal", economicDomain: "V3", isTestData: false, fundDomain: "FORMAL" },
  { ...old, _id: "v3-unmarked", economicDomain: "V3" }
];

function matches(row, filter) {
  if (filter.or) return filter.or.some((branch) => matches(row, branch));
  return Object.entries(filter).every(([key, expected]) => {
    const value = key.split(".").reduce((record, field) => record?.[field], row);
    if (expected.nin) return !expected.nin.includes(value);
    if (expected.in) return expected.in.includes(value);
    if (expected instanceof RegExp) return expected.test(String(value ?? ""));
    return value === expected;
  });
}

let admin = false;
let collectionReads = 0;
const db = {
  command: { nin: (value) => ({ nin: value }), in: (value) => ({ in: value }), or: (...branches) => ({ or: branches }) },
  serverDate: () => new Date(),
  RegExp: function ({ regexp, options }) { return new RegExp(regexp, options); },
  collection(name) {
    assert.equal(name, "orders");
    collectionReads++;
    let filter, size = orders.length, offset = 0;
    const sorts = [];
    const found = () => orders.filter((row) => matches(row, filter));
    const cursor = {
      where(value) { filter = value; return cursor; },
      orderBy(field, direction) { sorts.push([field, direction]); return cursor; },
      limit(value) { size = value; return cursor; },
      skip(value) { offset = value; return cursor; },
      async count() { return { total: found().length }; },
      async get() {
        if (sorts.length) assert.deepEqual(sorts, [["createdAt", "desc"], ["_id", "desc"]]);
        const sorted = sorts.length ? found().sort((a, b) => b.createdAt - a.createdAt || b._id.localeCompare(a._id)) : found();
        return { data: sorted.slice(offset, offset + size) };
      }
    };
    return cursor;
  },
  runTransaction() { assert.fail("Historical reads must not start a transaction"); }
};
const sandbox = { exports: {}, console, process: { env: runtime }, require(id) {
  if (id === "wx-server-sdk") return { init() {}, database: () => db };
  if (id === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: admin, identity: { uid: "fixture" } }) };
  return localRequire(id);
} };
vm.runInNewContext(fs.readFileSync(entry, "utf8"), sandbox, { filename: entry });
const call = (event) => sandbox.exports.main(event, { namespace });
const history = { action: "listOrders", historyOnly: true, status: "REFUND" };

async function run() {
  assert.equal((await call(history)).code, "ADMIN_FORBIDDEN");
  assert.equal((await call({ action: "getOrder", orderId: "old" })).code, "ADMIN_FORBIDDEN");
  assert.equal(collectionReads, 0);
  admin = true;
  const first = await call({ ...history, pageSize: 1 });
  assert.equal(first.data.historyOnly, true);
  assert.equal(first.data.total, 2);
  assert.equal(first.data.hasMore, true);
  assert.equal(first.data.list[0]._id, "pre-v3");
  const second = await call({ ...history, page: 2, pageSize: 1, keyword: "old" });
  assert.equal(second.data.list[0]._id, "old");
  assert.equal(second.data.list[0].maskedPhone, "138****7890");
  assert.equal(second.data.hasMore, false);
  const formalOrders = await call({ action: "listOrders" });
  assert.equal(formalOrders.data.total, 1);
  assert.equal(formalOrders.data.list[0]._id, "formal");
  assert.equal((await call({ ...history, receiptDue: true })).code, "INVALID_REQUEST");
  const detail = await call({ action: "getOrder", orderId: "old" });
  assert.equal(detail.data.historyOnly, true);
  assert.equal(detail.data.order.refundReview.remark, "审核记录");
  assert.equal(detail.data.order.refundRequest.amountFen, 995000);
  assert.doesNotMatch(JSON.stringify(detail), /13800007890|fixture street|private fixture/);
  assert.equal((await call({ action: "getOrder", orderId: "simulated" })).code, "PAYMENT_ENVIRONMENT_MISMATCH");
  assert.equal((await call({ action: "shipOrder", orderId: "old", company: "fixture", trackingNo: "fixture" })).code, "HISTORICAL_ORDER_READ_ONLY");
  assert.equal((await call({ action: "approveRefund", orderId: "old" })).code, "INVALID_REQUEST");
  delete runtime.V3_FORMAL_ORDER_RELEASE;
  assert.equal((await call({ ...history, V3_FORMAL_ORDER_RELEASE: "enabled" })).code, "TEST_ENVIRONMENT_REQUIRED");
  console.log("Formal history: permissions, refund pagination, masking, scope and read-only detail passed");
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
