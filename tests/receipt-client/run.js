const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const ROOT = path.resolve(__dirname, "..", "..");
const ORDER_SERVICE = path.join(ROOT, "miniprogram", "services", "order.js");
const ORDER_LIST = path.join(ROOT, "miniprogram", "pages", "order-list", "index.js");
const ORDER_DETAIL = path.join(ROOT, "miniprogram", "pages", "order-detail", "index.js");
const cases = [];
function test(name, run) { cases.push({ name, run }); }
function tick() { return new Promise((resolve) => setImmediate(resolve)); }

function resultOrder(status) {
  return { _id: "ORDER_1", orderNo: "TEST_ORDER_1", status: status || "RECEIVED", items: [], shippingInfo: {}, payAmountFen: 1999900 };
}

function loadOrderService(options = {}) {
  delete require.cache[require.resolve(ORDER_SERVICE)];
  const events = options.events || [];
  const user = { ensureCurrentUserReady: options.ensure || (() => { events.push("user-ready"); return Promise.resolve({ user: { _id: "U1" } }); }) };
  const cloud = {
    getCloudEnvironment: () => ({ envVersion: options.envVersion || "release" }),
    callFunction: options.callFunction || ((payload) => { events.push("cloud-call"); return Promise.resolve({ result: { success: true, data: { order: resultOrder() } } }); })
  };
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) {
    if (request === "../utils/cloud") return cloud;
    if (request === "./user") return user;
    return originalRequire.apply(this, arguments);
  };
  try { return require(ORDER_SERVICE); } finally { Module.prototype.require = originalRequire; }
}

function loadPage(file, orderService, modalResult) {
  delete require.cache[require.resolve(file)];
  let definition;
  const previousPage = global.Page;
  global.Page = (value) => { definition = value; };
  global.wx = {
    showModal({ success }) { success(modalResult || { confirm: true, cancel: false }); },
    showToast() {},
    navigateTo() {}
  };
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) {
    if (request === "../../services/order") return orderService;
    return originalRequire.apply(this, arguments);
  };
  try { require(file); } finally {
    Module.prototype.require = originalRequire;
    global.Page = previousPage;
  }
  return definition;
}

function pageInstance(definition, data) {
  return Object.assign({}, definition, {
    data: Object.assign({}, definition.data || {}, data || {}),
    setData(value) { Object.assign(this.data, value); }
  });
}

test("1 SHIPPED order exposes the confirm receipt button", () => {
  const service = loadOrderService();
  assert.strictEqual(service.toViewOrder(resultOrder("SHIPPED")).canConfirmReceipt, true);
  assert.match(fs.readFileSync(path.join(ROOT, "miniprogram/pages/order-list/index.wxml"), "utf8"), /canConfirmReceipt[\s\S]*(?:bindtap|catchtap)="confirmReceipt"/);
});

test("2 list button handler calls the order service", async () => {
  let called = 0;
  const page = pageInstance(loadPage(ORDER_LIST, { confirmReceipt() { called += 1; return Promise.resolve(); } }), { actionLoadingId: "" });
  page.confirmReceipt({ currentTarget: { dataset: { id: "ORDER_1" } } });
  await tick();
  assert.strictEqual(called, 1);
});

test("3 receipt service calls orderApi", async () => {
  let name = "";
  const service = loadOrderService({ callFunction(payload) { name = payload.name; return Promise.resolve({ result: { success: true, data: { order: resultOrder() } } }); } });
  await service.confirmReceipt("ORDER_1");
  assert.strictEqual(name, "orderApi");
});

test("4 receipt service trims and passes the exact orderId", async () => {
  let data;
  const service = loadOrderService({ callFunction(payload) { data = payload.data; return Promise.resolve({ result: { success: true, data: { order: resultOrder() } } }); } });
  await service.confirmReceipt("  ORDER_1  ");
  assert.strictEqual(data.orderId, "ORDER_1");
});

test("5 client and server use the same confirmReceipt action", async () => {
  let action;
  const service = loadOrderService({ callFunction(payload) { action = payload.data.action; return Promise.resolve({ result: { success: true, data: { order: resultOrder() } } }); } });
  await service.confirmReceipt("ORDER_1");
  assert.strictEqual(action, "confirmReceipt");
  assert.match(fs.readFileSync(path.join(ROOT, "cloudfunctions/orderApi/index.js"), "utf8"), /case "confirmReceipt":\s*\n\s*data = await confirmReceipt\(params\)/);
});

test("6 cancelling the modal never calls the service", async () => {
  let called = 0;
  const page = pageInstance(loadPage(ORDER_LIST, { confirmReceipt() { called += 1; return Promise.resolve(); } }, { confirm: false, cancel: true }), { actionLoadingId: "" });
  page.confirmReceipt({ currentTarget: { dataset: { id: "ORDER_1" } } });
  await tick();
  assert.strictEqual(called, 0);
});

test("7 confirming the modal always calls the service with its id", async () => {
  let orderId = "";
  const page = pageInstance(loadPage(ORDER_LIST, { confirmReceipt(value) { orderId = value; return Promise.resolve(); } }), { actionLoadingId: "" });
  page.confirmReceipt({ currentTarget: { dataset: { id: "ORDER_1" } } });
  await tick();
  assert.strictEqual(orderId, "ORDER_1");
});

test("8 bootstrap completes before the receipt cloud call", async () => {
  const events = [];
  const service = loadOrderService({ events });
  await service.confirmReceipt("ORDER_1");
  assert.deepStrictEqual(events, ["user-ready", "cloud-call"]);
});

test("9 bootstrap failure is explicit and prevents orderApi", async () => {
  let cloudCalls = 0;
  const service = loadOrderService({ ensure: () => Promise.reject(new Error("bootstrap failed")), callFunction: () => { cloudCalls += 1; } });
  await assert.rejects(service.confirmReceipt("ORDER_1"), (error) => error.orderStage === "USER_BOOTSTRAP_FAILED" && error.code === "USER_BOOTSTRAP_FAILED");
  assert.strictEqual(cloudCalls, 0);
});

test("10 cloud failure does not trigger a misleading order-list refresh", async () => {
  let refreshes = 0;
  const page = pageInstance(loadPage(ORDER_LIST, { confirmReceipt() { return Promise.reject(new Error("network")); } }), { actionLoadingId: "" });
  page.loadOrders = () => { refreshes += 1; };
  page.confirmReceipt({ currentTarget: { dataset: { id: "ORDER_1" } } });
  await tick(); await tick();
  assert.strictEqual(refreshes, 0);
});

test("11 list and detail pages share the same receipt service path", () => {
  const list = fs.readFileSync(ORDER_LIST, "utf8");
  const detail = fs.readFileSync(ORDER_DETAIL, "utf8");
  assert.match(list, /orderService\.confirmReceipt\(orderId\)/);
  assert.match(detail, /orderService\.confirmReceipt\(this\.orderId\)/);
});

test("12 existing order list query still uses listMyOrders", async () => {
  let action;
  const service = loadOrderService({ callFunction(payload) { action = payload.data.action; return Promise.resolve({ result: { success: true, data: { list: [], page: 1 } } }); } });
  await service.getMyOrders({ page: 1 });
  assert.strictEqual(action, "listMyOrders");
});

test("13 successful receipt keeps the SHIPPED to RECEIVED server transition", () => {
  const source = fs.readFileSync(path.join(ROOT, "cloudfunctions/orderApi/index.js"), "utf8");
  assert.match(source, /ORDER_STATUS\.SHIPPED,\s*\n\s*ORDER_STATUS\.RECEIVED/);
});

test("14 successful receipt initializes the reward processing state machine", () => {
  const source = fs.readFileSync(path.join(ROOT, "cloudfunctions/orderApi/index.js"), "utf8");
  assert.match(source, /const rewardProcessing = normalizeRewardProcessing\(current\.rewardProcessing, \{\s*\n\s*status: "PENDING"/);
  assert.match(source, /rewardProcessing: db\.command\.set\(rewardProcessing\)/);
  assert.match(source, /processOrderRewards\(\{ db, orderId: order\._id, performanceAlreadyRecorded: true \}\)/);
});

test("15 develop diagnostics expose only stage code and a bounded message", async () => {
  const entries = [];
  const originalError = console.error;
  console.error = (...args) => entries.push(args);
  try {
    const service = loadOrderService({ envVersion: "develop", callFunction: () => Promise.reject(Object.assign(new Error("transport failed"), { code: "NETWORK_ERROR" })) });
    await assert.rejects(service.confirmReceipt("ORDER_1"));
  } finally { console.error = originalError; }
  assert.strictEqual(entries[0][0], "[order-confirm-receipt]");
  assert.deepStrictEqual(Object.keys(entries[0][1]).sort(), ["code", "message", "stage"]);
  assert.strictEqual(entries[0][1].stage, "CALL_FUNCTION_FAILED");
});

test("16 receipt service preserves partial reward processing status", async () => {
  const service = loadOrderService({ callFunction() { return Promise.resolve({ result: { success: true, data: {
    order: resultOrder(), receiptCompleted: true, rewardProcessingStatus: "FAILED", rewardProcessingIncomplete: true
  } } }); } });
  const result = await service.confirmReceipt("ORDER_1");
  assert.strictEqual(result.receiptCompleted, true);
  assert.strictEqual(result.rewardProcessingStatus, "FAILED");
  assert.strictEqual(result.rewardProcessingIncomplete, true);
});

test("17 receipt pages distinguish receipt success from reward processing", () => {
  const source = fs.readFileSync(ORDER_LIST, "utf8") + fs.readFileSync(ORDER_DETAIL, "utf8");
  assert.match(source, /rewardProcessingIncomplete/);
  assert.match(source, /收货成功，奖励正在处理中/);
});

(async () => {
  let passed = 0;
  for (const item of cases) {
    try { await item.run(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`); }
  }
  console.log(`Receipt client tests: ${passed}/${cases.length} PASS`);
  process.exitCode = passed === cases.length ? 0 : 1;
})();
