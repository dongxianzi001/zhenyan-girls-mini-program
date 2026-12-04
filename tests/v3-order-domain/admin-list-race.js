const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const file = path.join(__dirname, "../../admin-web/src/views/OrdersPage.vue");
const script = fs.readFileSync(file, "utf8").split("<script setup>")[1].split("</script>")[0]
  .replace(/^import .*;\s*$/gm, "");
const requests = [];
const shipments = [];
const errors = [];
const warnings = [];
const route = { query: {} };
let onRouteQueryChange;
let taskRequests = 0;
const context = {
  ref: (value) => ({ value }), reactive: (value) => value,
  adminEnvironment: { valid: true, environmentName: "production" },
  useRoute: () => route, useRouter: () => ({ replace() {} }),
  watch(_, callback) { onRouteQueryChange = callback; }, onMounted() {},
  listOrders: (params) => new Promise((resolve, reject) => requests.push({ params, resolve, reject })),
  listPendingV3Tasks: async () => { taskRequests += 1; return { list: [], total: 0 }; },
  friendlyError: (error) => error.message,
  ElMessage: { warning(message) { warnings.push(message); }, error(message) { errors.push(message); }, success() {} },
  shipOrder: (data) => new Promise((resolve, reject) => shipments.push({ data, resolve, reject })),
};
vm.createContext(context);
vm.runInContext(script + "\nthis.page = { load, loadTasks, reset, showDueReceipts, rows, loading, loadError, filters, total, submitting, openShip, confirmShip, shipping, selectedOrder, shipDialog };", context);

async function main() {
  const page = context.page;
  await page.loadTasks();
  assert.strictEqual(taskRequests, 0);
  const incompatible = page.load();
  requests.shift().resolve({ list: [{ _id: "legacy" }], total: 1 });
  await incompatible;
  assert.strictEqual(page.rows.value.length, 0);
  assert.match(page.loadError.value, /正式订单服务/);
  const first = page.load();
  page.filters.status = "PAID";
  const second = page.load();
  requests[1].resolve({ formalOrder: true, historyOnly: false, list: [{ _id: "new", economicDomain: "V3" }], total: 1 });
  await second;
  requests[0].resolve({ list: [{ _id: "old" }], total: 1 });
  await first;
  assert.strictEqual(page.rows.value[0]._id, "new");
  const failure = page.load();
  requests[2].reject(new Error("网络错误"));
  await failure;
  assert.strictEqual(page.rows.value.length, 0);
  assert.strictEqual(page.loadError.value, "网络错误");
  page.reset();
  assert.strictEqual(requests[3].params.status, "");
  requests[3].resolve({ formalOrder: true, historyOnly: false, list: [], total: 0 });
  const template = fs.readFileSync(file, "utf8").split("<template>")[1];
  assert.match(template, /查看并核款/);
  assert.match(template, /v-if="testOrder && !filters.historyOnly"/);
  assert.doesNotMatch(template, /confirmIncomingPayment/);
  page.openShip({ _id: "ship-1" });
  page.shipping.company = "TEST"; page.shipping.trackingNo = "TEST-1";
  const shipping = page.confirmShip();
  await page.confirmShip();
  page.openShip({ _id: "ship-2" });
  assert.strictEqual(shipments.length, 1);
  assert.strictEqual(shipments[0].data.orderId, "ship-1");
  assert.strictEqual(page.selectedOrder.value._id, "ship-1");
  shipments[0].reject(Object.assign(new Error("发货失败"), { functionName: "adminOrderApi", code: "INVALID_SHIPPING_INFO" })); await shipping;
  assert.strictEqual(page.submitting.value, false);
  assert.strictEqual(page.shipDialog.value, true);
  const uncertainShip = page.confirmShip();
  shipments[1].reject(new Error("network lost"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(warnings.at(-1), /发货结果尚未确定/);
  assert.strictEqual(page.shipDialog.value, false);
  requests[requests.length - 1].resolve({ formalOrder: true, historyOnly: false, list: [{ _id: "ship-1", economicDomain: "V3", status: "SHIPPED" }], total: 1 });
  await uncertainShip;
  assert.strictEqual(page.rows.value[0].status, "SHIPPED");
  page.showDueReceipts();
  const dueRequest = requests[requests.length - 1];
  assert.strictEqual(dueRequest.params.receiptDue, true);
  assert.strictEqual(dueRequest.params.status, "SHIPPED");
  dueRequest.resolve({ formalOrder: true, historyOnly: false, list: [{ _id: "wrong", economicDomain: "V3" }], economicDomain: "V3", total: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(page.rows.value.length, 0);
  assert.match(page.loadError.value, /尚未支持到期收货筛选/);
  route.query = { history: "1", status: "REFUND", economicDomain: "V3" };
  onRouteQueryChange();
  const historyRequest = requests.at(-1);
  assert.equal(historyRequest.params.historyOnly, true);
  assert.equal(historyRequest.params.status, "REFUND");
  assert.equal(historyRequest.params.economicDomain, "");
  historyRequest.resolve({ formalOrder: true, historyOnly: true, list: [{ _id: "history" }], total: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.rows.value[0]._id, "history");
  page.openShip(page.rows.value[0]);
  assert.equal(page.shipDialog.value, false);
  page.showDueReceipts();
  assert.equal(requests.at(-1), historyRequest);
  const testContext = { ...context, adminEnvironment: { valid: true, environmentName: "test" } };
  vm.runInNewContext(script + "\nthis.loadTestTasks = loadTasks;", testContext);
  await testContext.loadTestTasks();
  assert.equal(taskRequests, 1);
  console.log("Admin order list handles stale requests, errors, reset and shipment submission");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
