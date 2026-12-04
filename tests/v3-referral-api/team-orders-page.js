const assert = require("assert");
const Module = require("module");
let page, calls = [], failPageTwo = true;
global.Page = (definition) => { page = definition; };
const referral = { async listMyV3ReceivedTeamOrders({ page: requested }) {
  calls.push(requested);
  if (requested === 2 && failPageTwo) { failPageTwo = false; throw new Error("网络故障"); }
  return { page: requested, hasMore: requested === 1, list: [{ _id: `order-${requested}`, amountFen: 45000, receivedAt: "2026-11-01T00:00:00Z" }] };
} };
const original = Module.prototype.require;
try { Module.prototype.require = function (name) { return name === "../../services/referral" ? referral : original.apply(this, arguments); }; require("../../miniprogram/pages/v3-team-orders/index.js"); }
finally { Module.prototype.require = original; }
page.setData = function (data) { Object.assign(this.data, data); };
async function main() {
  await page.loadOrders(true);
  assert.strictEqual(page.data.list.length, 1);
  await page.loadOrders(false);
  assert.strictEqual(page.data.list.length, 1);
  assert.strictEqual(page.data.error, "网络故障");
  await page.retry();
  assert.deepStrictEqual(calls, [1, 2, 2]);
  assert.deepStrictEqual(page.data.list.map((item) => item._id), ["order-1", "order-2"]);
  assert.strictEqual(page.data.hasMore, false);
  console.log("V3 team order page pagination and retry passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
