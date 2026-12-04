const assert = require("assert");
const Module = require("module");
let page, calls = [], fail = true;
global.Page = (value) => { page = value; };
const walletService = { async getMyWallet(options) {
  calls.push(options);
  if (options.page === 2 && fail) { fail = false; throw new Error("network"); }
  const secondRecord = options.page === 2;
  const secondWithdrawal = options.withdrawPage === 2;
  return { wallet: { availableBalanceFen: 0 }, rules: { enabled: false }, total: 2, withdrawalTotal: 2,
    records: [{ _id: secondRecord ? "r2" : "r1", amountFen: 100 }],
    withdrawals: [{ _id: secondWithdrawal ? "w2" : "w1", amountFen: 100 }] };
} };
const original = Module.prototype.require;
try { Module.prototype.require = function (name) { return name === "../../services/wallet" ? walletService : original.apply(this, arguments); }; require("../../miniprogram/pages/wallet/index.js"); }
finally { Module.prototype.require = original; }
page.setData = function (patch) { Object.assign(this.data, patch); };
async function main() {
  await page.loadWallet();
  assert.strictEqual(page.data.hasMoreRecords, true);
  assert.strictEqual(page.data.hasMoreWithdrawals, true);
  await page.loadMoreRecords();
  assert.strictEqual(page.data.moreError, "流水加载失败，请重试");
  assert.strictEqual(page.data.recordPage, 1);
  await page.loadMoreRecords();
  await page.loadMoreWithdrawals();
  assert.deepStrictEqual(page.data.records.map((row) => row._id), ["r1", "r2"]);
  assert.deepStrictEqual(page.data.withdrawals.map((row) => row._id), ["w1", "w2"]);
  assert.strictEqual(page.data.hasMoreRecords, false);
  assert.strictEqual(page.data.hasMoreWithdrawals, false);
  assert.strictEqual(page.data.amounts.availableText, "¥0.00");
  assert.strictEqual(calls.length, 4);
  const pending = [];
  walletService.getMyWallet = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
  const older = page.loadWallet();
  const newer = page.loadWallet();
  pending[1].resolve({ wallet: {}, rules: { enabled: false }, records: [{ _id: "latest", amountFen: 0 }], withdrawals: [], total: 1, withdrawalTotal: 0 });
  await newer;
  pending[0].reject(new Error("旧请求失败"));
  await older;
  assert.strictEqual(page.data.records[0]._id, "latest");
  assert.strictEqual(page.data.amounts.availableText, "—");
  assert.strictEqual(page.data.error, "");
  console.log("V3 wallet historical pagination tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
