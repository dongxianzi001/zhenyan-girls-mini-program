const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const ROOT = path.resolve(__dirname, "..", "..");
const ADMIN_ORDER_API = path.join(ROOT, "cloudfunctions", "adminOrderApi", "index.js");
const ORDER_API = path.join(ROOT, "cloudfunctions", "orderApi", "index.js");

function clone(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") return Object.keys(value).reduce((result, key) => {
    result[key] = clone(value[key]);
    return result;
  }, {});
  return value;
}

function matches(row, query) {
  return Object.keys(query || {}).every((key) => row[key] === query[key]);
}

function applyData(db, row, data) {
  const next = Object.assign({}, row);
  Object.keys(data || {}).forEach((key) => {
    const value = data[key];
    const wholeSet = value && value.__wholeObjectSet === true;
    const actual = wholeSet ? value.value : value;
    const plainObject = actual && typeof actual === "object" && Object.getPrototypeOf(actual) === Object.prototype;
    if (db.strictNullObjectUpdates && row[key] === null && plainObject && !wholeSet) {
      throw new Error(`PathNotViable:${key}`);
    }
    next[key] = clone(actual);
  });
  return next;
}

class Query {
  constructor(db, state, name, query) { this.db = db; this.state = state; this.name = name; this.query = query || {}; this.take = null; }
  where(query) { return new Query(this.db, this.state, this.name, Object.assign({}, this.query, query)); }
  limit(value) { this.take = value; return this; }
  skip() { return this; }
  orderBy() { return this; }
  rows() {
    let rows = (this.state[this.name] || []).filter((row) => matches(row, this.query));
    if (this.take !== null) rows = rows.slice(0, this.take);
    return rows;
  }
  async get() { return { data: clone(this.rows()) }; }
  async count() { return { total: this.rows().length }; }
  async update({ data }) {
    let updated = 0;
    (this.state[this.name] || []).forEach((row, index, rows) => {
      if (matches(row, this.query)) { rows[index] = applyData(this.db, row, data); updated += 1; }
    });
    return { stats: { updated } };
  }
}

class Collection extends Query {
  constructor(db, state, name) { super(db, state, name, {}); }
  doc(id) {
    return { update: async ({ data }) => {
      const rows = this.state[this.name] || [];
      const index = rows.findIndex((row) => row._id === id);
      if (index < 0) throw new Error(`missing ${this.name}/${id}`);
      rows[index] = applyData(this.db, rows[index], data);
      return { stats: { updated: 1 } };
    } };
  }
  async add({ data }) {
    const rows = this.state[this.name] || (this.state[this.name] = []);
    const id = data._id || `${this.name}_${++this.db.nextId}`;
    rows.push(Object.assign({ _id: id }, clone(data)));
    return { _id: id };
  }
}

class MemoryDb {
  constructor(seed) {
    this.state = clone(seed);
    this.nextId = 0;
    this.strictNullObjectUpdates = true;
    this.command = {
      set: (value) => ({ __wholeObjectSet: true, value: clone(value) }),
      lte: (value) => value
    };
  }
  collection(name) { return new Collection(this, this.state, name); }
  serverDate() { return new Date("2026-09-02T01:00:00.000Z"); }
  async runTransaction(callback) {
    const state = clone(this.state);
    const transaction = { collection: (name) => new Collection(this, state, name) };
    const result = await callback(transaction);
    this.state = state;
    return { result };
  }
  rows(name) { return clone(this.state[name] || []); }
  find(name, id) { return this.rows(name).find((row) => row._id === id); }
}

function loadApi(file, cloud, replacements = {}) {
  delete require.cache[require.resolve(file)];
  const adminIdentityPath = path.join(path.dirname(file), "adminIdentity.js");
  if (fs.existsSync(adminIdentityPath)) delete require.cache[require.resolve(adminIdentityPath)];
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) {
    if (request === "wx-server-sdk") return cloud;
    if (Object.prototype.hasOwnProperty.call(replacements, request)) return replacements[request];
    return originalRequire.apply(this, arguments);
  };
  try { return require(file); } finally { Module.prototype.require = originalRequire; }
}

function adminSdk() {
  return { SYMBOL_DEFAULT_ENV: "test", init() { return { auth() { return { getUserInfo() { return { uid: "TEST_ADMIN_UID" }; } }; } }; } };
}

async function createScenario() {
  const order = {
    _id: "REFUND_ORDER",
    orderNo: "TEST_REFUND_ORDER",
    openid: "BUYER_OPENID",
    status: "PAID",
    payAmountFen: 999900,
    refundRequest: null,
    refundReview: null,
    refundPendingAt: new Date("2026-09-01T00:00:00.000Z"),
    refundedAt: new Date("2026-09-01T00:00:00.000Z"),
    shippedAt: null,
    receivedAt: null
  };
  const db = new MemoryDb({
    orders: [order],
    users: [],
    systemSettings: [
      { _id: "ADMIN_UIDS", key: "adminUids", value: ["TEST_ADMIN_UID"] },
      { _id: "ADMIN_OPENIDS", key: "adminOpenids", value: [] }
    ],
    adminAuditLogs: [],
    performanceRecords: [],
    rewardLedgers: [],
    directRewardSequences: [],
    paymentTransactionClaims: [{ _id: "CLAIM", orderId: order._id, status: "ACTIVE" }]
  });
  const cloud = {
    DYNAMIC_CURRENT_ENV: "test",
    init() {},
    database() { return db; },
    getWXContext() { return { OPENID: "BUYER_OPENID" }; }
  };
  const orderApi = loadApi(ORDER_API, cloud);
  const requested = await orderApi.main({ action: "requestRefund", orderId: order._id, reason: "商品暂时不需要", contact: "13800000000" });
  assert.strictEqual(requested.success, true);
  const adminApi = loadApi(ADMIN_ORDER_API, cloud, { "@cloudbase/node-sdk": adminSdk() });
  const rejected = await adminApi.main({ action: "rejectRefund", orderId: order._id, remark: "订单已经进入备货流程" }, {});
  assert.strictEqual(rejected.success, true);
  return { db, orderApi, adminApi, order: db.find("orders", order._id) };
}

const cases = [];
function test(name, run) { cases.push({ name, run }); }

test("1 PAID order can request a refund", async () => {
  const { db } = await createScenario();
  assert.ok(db.rows("adminAuditLogs")[0].refundRequest);
});
test("2 rejection restores PAID", async () => assert.strictEqual((await createScenario()).order.status, "PAID"));
test("3 original refund request remains", async () => {
  const { order } = await createScenario();
  assert.strictEqual(order.refundRequest.reason, "商品暂时不需要");
  assert.strictEqual(order.refundRequest.amountFen, 999900);
  assert.ok(order.refundRequest.requestedAt instanceof Date);
});
test("4 review is REJECTED", async () => assert.strictEqual((await createScenario()).order.refundReview.status, "REJECTED"));
test("5 rejection reason and user message remain", async () => {
  const review = (await createScenario()).order.refundReview;
  assert.strictEqual(review.remark, "订单已经进入备货流程");
  assert.match(review.message, /订单可继续正常履约/);
});
test("6 reviewer and review time remain", async () => {
  const review = (await createScenario()).order.refundReview;
  assert.strictEqual(review.reviewedBy, "TEST_ADMIN_UID");
  assert.ok(review.reviewedAt instanceof Date);
});
test("7 refundPendingAt is null", async () => assert.strictEqual((await createScenario()).order.refundPendingAt, null));
test("8 refundedAt is null", async () => assert.strictEqual((await createScenario()).order.refundedAt, null));
test("9 rejected order can still ship", async () => {
  const { adminApi } = await createScenario();
  const result = await adminApi.main({ action: "shipOrder", orderId: "REFUND_ORDER", company: "TEST物流", trackingNo: "TEST_TRACKING" }, {});
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.order.status, "SHIPPED");
});
test("10 rejection creates no performance", async () => assert.strictEqual((await createScenario()).db.rows("performanceRecords").length, 0));
test("11 rejection creates no rewards", async () => assert.strictEqual((await createScenario()).db.rows("rewardLedgers").length, 0));
test("12 rejection does not advance direct sequence", async () => assert.strictEqual((await createScenario()).db.rows("directRewardSequences").length, 0));
test("13 confirmed payment claim remains ACTIVE", async () => assert.strictEqual((await createScenario()).db.find("paymentTransactionClaims", "CLAIM").status, "ACTIVE"));
test("14 rejection audit preserves status reason and request", async () => {
  const audit = (await createScenario()).db.rows("adminAuditLogs").find((row) => row.action === "REFUND_REJECTED");
  assert.ok(audit);
  assert.strictEqual(audit.beforeStatus, "REFUND_REVIEW");
  assert.strictEqual(audit.afterStatus, "PAID");
  assert.strictEqual(audit.operationReason, "订单已经进入备货流程");
  assert.strictEqual(audit.refundRequest.reason, "商品暂时不需要");
});
test("15 nullable refund objects use whole-object replacement", async () => {
  await createScenario();
  const sources = [fs.readFileSync(ORDER_API, "utf8"), fs.readFileSync(ADMIN_ORDER_API, "utf8")].join("\n");
  assert.doesNotMatch(sources, /["'](?:refundRequest|refundReview)\.[^"']+["']\s*:/);
  assert.match(sources, /refundReview: Object\.assign/);
});
test("16 a later refund request keeps the prior rejected round in audit", async () => {
  const { db, orderApi } = await createScenario();
  const result = await orderApi.main({ action: "requestRefund", orderId: "REFUND_ORDER", reason: "再次申请退款", contact: "13800000000" });
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.order.status, "REFUND_REVIEW");
  assert.strictEqual(result.data.order.refundRequest.reason, "再次申请退款");
  const priorAudit = db.rows("adminAuditLogs").find((row) => row.action === "REFUND_REJECTED");
  assert.strictEqual(priorAudit.refundRequest.reason, "商品暂时不需要");
  assert.strictEqual(priorAudit.operationReason, "订单已经进入备货流程");
});

async function completeSecondRefundRound() {
  const scenario = await createScenario();
  await scenario.orderApi.main({ action: "requestRefund", orderId: "REFUND_ORDER", reason: "再次申请退款", contact: "13800000000" });
  const requested = scenario.db.find("orders", "REFUND_ORDER");
  await scenario.adminApi.main({ action: "approveRefund", orderId: "REFUND_ORDER", remark: "第二次审核通过" }, {});
  const pending = scenario.db.find("orders", "REFUND_ORDER");
  await scenario.adminApi.main({ action: "confirmRefunded", orderId: "REFUND_ORDER", remark: "退款已完成" }, {});
  return { ...scenario, requested, pending, completed: scenario.db.find("orders", "REFUND_ORDER") };
}

test("17 a repeated refund request replaces the rejected current review", async () => {
  const { requested } = await completeSecondRefundRound();
  assert.strictEqual(requested.refundReview.status, "PENDING");
  assert.doesNotMatch(requested.refundReview.message, /订单可继续正常履约/);
});
test("18 approving a later refund clears the old rejection message", async () => {
  const { pending } = await completeSecondRefundRound();
  assert.strictEqual(pending.status, "REFUND_PENDING");
  assert.strictEqual(pending.refundReview.status, "APPROVED");
  assert.strictEqual(pending.refundReview.message, "");
});
test("19 a completed refund does not expose the old rejection message", async () => {
  const { completed } = await completeSecondRefundRound();
  assert.strictEqual(completed.status, "REFUNDED");
  assert.strictEqual(completed.refundReview.status, "COMPLETED");
  assert.strictEqual(completed.refundReview.message, "");
});
test("20 the first rejection remains in immutable audit history", async () => {
  const { db } = await completeSecondRefundRound();
  const rejected = db.rows("adminAuditLogs").find((row) => row.action === "REFUND_REJECTED");
  assert.ok(rejected);
  assert.strictEqual(rejected.beforeStatus, "REFUND_REVIEW");
  assert.strictEqual(rejected.afterStatus, "PAID");
});
test("21 the approved round has its own current remark", async () => {
  const { pending } = await completeSecondRefundRound();
  assert.strictEqual(pending.refundReview.remark, "第二次审核通过");
});
test("22 refund completion preserves the approving reviewer without stale status text", async () => {
  const { completed } = await completeSecondRefundRound();
  assert.strictEqual(completed.refundReview.reviewedBy, "TEST_ADMIN_UID");
  assert.ok(completed.refundReview.reviewedAt instanceof Date);
  assert.strictEqual(completed.refundReview.remark, "退款已完成");
});

(async () => {
  let passed = 0;
  for (const item of cases) {
    try { await item.run(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`); }
  }
  console.log(`Refund rejection history tests: ${passed}/${cases.length} passed`);
  process.exitCode = passed === cases.length ? 0 : 1;
})();
