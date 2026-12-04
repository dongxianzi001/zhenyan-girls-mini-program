const assert = require("assert");
const Module = require("module");
let definition, resolveLate, calls = 0;
global.Page = (page) => { definition = page; };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/order") return { getOrderDetail: () => ++calls === 1
      ? new Promise((resolve) => { resolveLate = resolve; }) : Promise.resolve({ order: { status: "SHIPPED" } }) };
    if (name === "../../utils/timeout") return { withTimeout: (request) => original.call(this, name).withTimeout(request, 5) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/order-detail/index.js");
} finally { Module.prototype.require = original; }
const page = { ...definition, data: structuredClone(definition.data), orderId: "order" };
page.setData = (patch) => Object.assign(page.data, patch);
(async () => {
  await page.loadOrder();
  assert.strictEqual(page.data.state, "error");
  assert.match(page.data.message, /超时/);
  await page.loadOrder();
  assert.strictEqual(page.data.order.status, "SHIPPED");
  resolveLate({ order: { status: "PENDING_PAYMENT" } });
  await new Promise(setImmediate);
  assert.strictEqual(page.data.order.status, "SHIPPED");
  console.log("Order detail timeout can retry without stale overwrite");
})().catch((error) => { console.error(error); process.exitCode = 1; });
