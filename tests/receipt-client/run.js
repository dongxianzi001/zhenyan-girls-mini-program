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

function loadPage(file, orderService, modalResult, environment, referralService) {
  delete require.cache[require.resolve(file)];
  let definition;
  const previousPage = global.Page;
  global.Page = (value) => { definition = value; };
  global.wx = {
    showModal({ success }) { success(modalResult || { confirm: true, cancel: false }); },
    showToast() {},
    navigateTo() {},
    setNavigationBarTitle() {}
  };
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) {
    if (request === "../../services/order") return orderService;
    if (request === "../../services/referral" && referralService) return referralService;
    if (request === "../../config/environment" && environment) return { resolveCurrentEnvironment: () => environment };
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

test("formal history navigation requests the separate read-only order list", async () => {
  const calls = [];
  const mocks = { getMyOrders: async (input) => { calls.push(input); return { list: [], page: 1, hasMore: false, historyOnly: input.historyOnly }; } };
  const definition = loadPage(ORDER_LIST, mocks, null, { valid: true, environmentName: "production" });
  const normal = pageInstance(definition);
  const history = pageInstance(definition);
  await normal.onLoad({});
  await history.onLoad({ history: "1", status: "REFUND" });
  assert.strictEqual(normal.data.historyAvailable, true);
  assert.strictEqual(normal.data.historyOnly, false);
  assert.strictEqual(history.data.historyOnly, true);
  assert.deepStrictEqual(calls, [{ status: "", page: 1, pageSize: 10 }, { status: "REFUND", page: 1, pageSize: 10, historyOnly: true }]);
  const template = fs.readFileSync(path.join(ROOT, "miniprogram/pages/order-list/index.wxml"), "utf8");
  assert.match(template, /wx:if="{{!historyOnly}}" class="order-actions"/);
});

test("1 ordinary order lists expose receipt only for shipped V3 orders", () => {
  const service = loadOrderService();
  assert.strictEqual(service.toViewOrder(Object.assign(resultOrder("SHIPPED"), { economicDomain: "V3" })).canConfirmReceipt, true);
  for (const economicDomain of ["V2", undefined]) {
    assert.strictEqual(service.toViewOrder(Object.assign(resultOrder("SHIPPED"), { economicDomain })).canConfirmReceipt, false);
  }
  assert.match(service.toViewOrder(Object.assign(resultOrder("SHIPPED"), { economicDomain: "V3" })).statusNote, /发货满7天后自动确认/);
  assert.strictEqual(service.toViewOrder(Object.assign(resultOrder("SHIPPED"), { economicDomain: "V2" })).statusNote, "商品已发出");
  for (const page of ["order-list", "order-detail"]) {
    const template = fs.readFileSync(path.join(ROOT, `miniprogram/pages/${page}/index.wxml`), "utf8");
    assert.match(template, /wx:if="\{\{(?:item|order)\.canConfirmReceipt\}\}"[^>]*(?:bindtap|catchtap)="confirmReceipt"/);
  }
  assert.strictEqual(service.toViewOrder(Object.assign(resultOrder("PENDING_PAYMENT"), { economicDomain: "V3" })).canPay, true);
});

test("allowlisted shipped legacy receipt is exposed in detail only", async () => {
  const order = { ...resultOrder("SHIPPED"), economicDomain: "V2", legacyReceiptAvailable: true };
  const service = loadOrderService({ callFunction: async () => ({ result: { success: true, data: { order } } }) });
  assert.strictEqual(service.toViewOrder(order).canConfirmReceipt, false);
  assert.strictEqual((await service.getOrderDetail(order._id)).order.canConfirmReceipt, true);
  order.status = "RECEIVED";
  assert.strictEqual((await service.getOrderDetail(order._id)).order.canConfirmReceipt, false);
});

test("historical refund details remain readable without enabling a refund action", () => {
  const service = loadOrderService();
  const order = service.toViewOrder(Object.assign(resultOrder("REFUNDED"), {
    economicDomain: "V2", refundRequest: { amountFen: 45000, reason: "历史申请" }
  }));
  assert.strictEqual(order.refundAmountYuan, "450.00");
  assert.strictEqual(order.refundRequest.reason, "历史申请");
  assert.strictEqual(order.canRequestRefund, false);
  assert.strictEqual(service.toViewOrder(Object.assign(resultOrder(), { refundRequest: {} })).refundAmountYuan, "");
  const completedWithoutApplication = service.toViewOrder(Object.assign(resultOrder("REFUNDED"), {
    refundedAt: "2026-08-30T02:00:00.000Z"
  }));
  assert.ok(completedWithoutApplication.refundedAtText);
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, "miniprogram/app.json"), "utf8"));
  assert.ok(!app.pages.includes("pages/refund-apply/index"));
  const template = fs.readFileSync(path.join(ROOT, "miniprogram/pages/order-detail/index.wxml"), "utf8");
  assert.match(template, /order\.refundRequest \|\| order\.refundedAtText/);
  assert.match(template, /历史退款记录/);
  assert.match(template, /order\.refundRequest\.reason/);
  assert.doesNotMatch(template, /bindtap="requestRefund"/);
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
  assert.match(fs.readFileSync(path.join(ROOT, "cloudfunctions/orderApi/index.js"), "utf8"), /case "confirmReceipt":\s*\n\s*data = await confirmReceipt\(params, context, formal\)/);
});

test("6 cancelling the modal never calls the service", async () => {
  let called = 0;
  const page = pageInstance(loadPage(ORDER_LIST, { confirmReceipt() { called += 1; return Promise.resolve(); } }, { confirm: false, cancel: true }), { actionLoadingId: "" });
  page.confirmReceipt({ currentTarget: { dataset: { id: "ORDER_1" } } });
  await tick();
  assert.strictEqual(called, 0);
});

test("an eligible buyer can open the invite form before receipt without blocking order actions", async () => {
  const order = { ...resultOrder("SHIPPED"), economicDomain: "V3", canConfirmReceipt: true };
  const definition = loadPage(ORDER_DETAIL, { getOrderDetail: async () => ({ order }) }, null, null, {
    getMyReferralInfo: async () => ({ canAcceptInvite: true, candidate: null })
  });
  const page = pageInstance(definition);
  page.orderId = order._id;
  await page.loadOrder();
  await tick();
  assert.strictEqual(page.data.showInviteBeforeReceipt, true);
  let entered;
  global.wx.navigateTo = ({ url }) => { entered = url; };
  page.openInviteBeforeReceipt();
  assert.strictEqual(entered, "/pages/referral/index?mode=enter");
  for (const getMyReferralInfo of [
    async () => ({ canAcceptInvite: true, candidate: { nickname: "Inviter" } }),
    async () => ({ canAcceptInvite: false }),
    () => { throw new Error("Referral unavailable"); }
  ]) {
    const variant = pageInstance(loadPage(ORDER_DETAIL, { getOrderDetail: async () => ({ order }) }, null, null, { getMyReferralInfo }));
    variant.orderId = order._id;
    await variant.loadOrder();
    await tick();
    assert.strictEqual(variant.data.state, "success");
    assert.strictEqual(variant.data.showInviteBeforeReceipt, false);
    assert.strictEqual(variant.data.order.canConfirmReceipt, true);
  }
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
  assert.match(source, /\[ORDER_STATUS\.SHIPPED, ORDER_STATUS\.RECEIVED\]/);
  assert.match(source, /actor: \{ type: "MEMBER", id: openid \}/);
});

test("14 successful receipt initializes the reward processing state machine", () => {
  const source = fs.readFileSync(path.join(ROOT, "cloudfunctions/shared/v3-auto-receipt.js"), "utf8");
  assert.match(source, /formal \? \["LIFETIME", "DIRECT_RECRUIT"\] : \["LIFETIME", "DIRECT_RECRUIT", "DIRECT_SIMULATION", "NATIONAL_SIMULATION"\]/);
  assert.match(source, /\.\.\.requiredKinds, formal \? "MARKET_FORMAL" : "MARKET_SIMULATION"/);
  assert.match(source, /status: "PENDING"/);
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
