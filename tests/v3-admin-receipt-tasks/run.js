const assert = require("assert"), Module = require("module");
const kinds = ["LIFETIME", "DIRECT_RECRUIT", "DIRECT_SIMULATION", "NATIONAL_SIMULATION", "MARKET_SIMULATION"], eventId = "ORDER_RECEIVED:o";
const tasks = kinds.map((kind) => ({ _id: `V3_TASK:${kind}:${eventId}`, domain: "V3", kind, eventId, status: "PENDING", attempts: 0 }));
let allowed = true, failMarket = true, legacyEvent = false, receiptError = "", failAudit = false;
const db = { command: { inc: (value) => ({ increment: value }) }, serverDate: () => new Date(), collection(name) { let filter = {};
  const q = { where(value) { filter = value; return q; }, limit() { return q; }, async get() { return { data: name === "v3EconomicTasks" ? tasks.filter((row) => Object.entries(filter).every(([k, v]) => row[k] === v)) : name === "orders" ? [{ _id: "o", economicDomain: "V3", status: "RECEIVED" }] : name === "v3EconomicEvents" && legacyEvent ? [{ _id: eventId, domain: "V3" }] : [] }; },
    async update({ data }) { if (failAudit && data.lastErrorCode) throw Error("audit unavailable"); let updated = 0; for (const row of tasks) if (Object.entries(filter).every(([k, v]) => row[k] === v)) { for (const [key, value] of Object.entries(data)) row[key] = value && value.increment ? (row[key] || 0) + value.increment : value; updated++; } return { stats: { updated } }; } }; return q; } };
const original = Module.prototype.require; let api;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db };
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: allowed, identity: { uid: "admin" } }) };
    if (name === "./_shared/v3-auto-receipt") return { autoReceiveV3Order: async () => { if (receiptError) throw Object.assign(new Error(receiptError), { code: receiptError }); return { received: true, eventId }; } };
    const handlers = { "./_shared/v3-lifetime-performance": "recordV3LifetimePerformance", "./_shared/v3-direct-recruit": "recordV3DirectRecruit",
      "./_shared/v3-simulated-direct": "createSimulatedDirectReward", "./_shared/v3-simulated-national-sales": "recordV3SimulatedNationalSale", "./_shared/v3-simulated-markets": "recordSimulatedMarkets" };
    if (handlers[name]) return { [handlers[name]]: async () => { if (name === "./_shared/v3-simulated-markets" && failMarket) throw Object.assign(new Error("blocked"), { code: "V3_GRADE_MONTH_INCOMPLETE" }); return { created: true }; } };
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminOrderApi/index.js");
} finally { Module.prototype.require = original; }
async function main() {
  const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" }, event = { action: "processV3DueReceipt", orderId: "o" };
  allowed = false; assert.strictEqual((await api.main(event, ctx)).code, "ADMIN_FORBIDDEN"); allowed = true;
  allowed = false; assert.strictEqual((await api.main({ action: "getOrder", orderId: "o" }, ctx)).code, "ADMIN_FORBIDDEN"); allowed = true;
  const initial = await api.main({ action: "getOrder", orderId: "o" }, ctx);
  assert.strictEqual(initial.data.receiptTasks.length, 5);
  assert.ok(initial.data.receiptTasks.every((task) => task.status === "PENDING"));
  receiptError = "V3_RECEIPT_PACKAGE_INVALID";
  const invalidPackage = await api.main(event, ctx);
  assert.strictEqual(invalidPackage.code, "V3_RECEIPT_PACKAGE_INVALID");
  assert.match(invalidPackage.message, /未确认收货/);
  assert.strictEqual(tasks.filter((task) => task.status === "DONE").length, 0);
  receiptError = "V3_REFERRAL_CYCLE";
  const cycle = await api.main(event, ctx);
  assert.strictEqual(cycle.code, "V3_REFERRAL_CYCLE");
  assert.match(cycle.message, /推荐关系存在循环/);
  assert.strictEqual(tasks.filter((task) => task.status === "DONE").length, 0);
  receiptError = "V3_REFERRAL_MEMBER_INVALID";
  const invalidMember = await api.main(event, ctx);
  assert.strictEqual(invalidMember.code, "V3_REFERRAL_MEMBER_INVALID");
  assert.match(invalidMember.message, /身份凭证.*未确认收货/);
  assert.strictEqual(tasks.filter((task) => task.status === "DONE").length, 0);
  receiptError = "";
  let result = await api.main(event, ctx);
  assert.strictEqual(result.data.economicProcessingComplete, false);
  assert.strictEqual(result.data.processing.marketSimulation.code, "V3_GRADE_MONTH_INCOMPLETE");
  assert.strictEqual(result.data.processing.marketSimulation.failureRecorded, true);
  assert.strictEqual(tasks[4].attempts, 1);
  assert.strictEqual(tasks[4].lastErrorCode, "V3_GRADE_MONTH_INCOMPLETE");
  failAudit = true;
  result = await api.main(event, ctx);
  assert.strictEqual(result.data.processing.marketSimulation.failureRecorded, false);
  assert.strictEqual(tasks[4].status, "PENDING");
  assert.strictEqual(tasks[4].attempts, 1);
  failAudit = false;
  assert.strictEqual(tasks.filter((task) => task.status === "DONE").length, 4);
  failMarket = false; result = await api.main(event, ctx);
  assert.strictEqual(result.data.economicProcessingComplete, true);
  assert.strictEqual(tasks.filter((task) => task.status === "DONE").length, 5);
  const completed = await api.main({ action: "getOrder", orderId: "o" }, ctx);
  assert.ok(completed.data.receiptTasks.every((task) => task.status === "DONE"));
  result = await api.main(event, ctx); assert.strictEqual(result.data.economicProcessingComplete, true);
  const market = tasks.pop(); legacyEvent = true;
  const missing = await api.main({ action: "getOrder", orderId: "o" }, ctx);
  assert.strictEqual(missing.data.receiptTasks.find((task) => task.kind === "MARKET_SIMULATION").status, "UNKNOWN");
  result = await api.main(event, ctx);
  assert.strictEqual(result.data.economicProcessingComplete, false);
  assert.strictEqual(result.data.processing.marketSimulation.code, "V3_MARKET_TASK_MISSING");
  assert.strictEqual(tasks.length, 4);
  tasks.push(market); legacyEvent = false;
  assert.strictEqual((await api.main(event, { namespace: "wrong" })).code, "TEST_ENVIRONMENT_REQUIRED");
  console.log("V3 admin receipt task tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
