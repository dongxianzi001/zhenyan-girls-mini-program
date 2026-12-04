const assert = require("assert");
const Module = require("module");
let page;
let resolveFirst;
const stored = new Map();
const wallet = { getMyWallet: () => new Promise((resolve) => { resolveFirst = resolve; }), listBankCards: async () => ({ cards: [] }) };
global.Page = (value) => { page = value; };
global.wx = { showToast() {}, getStorageSync: (key) => stored.get(key),
  setStorageSync: (key, value) => stored.set(key, value), removeStorageSync: (key) => stored.delete(key) };
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/wallet") return wallet;
    if (name === "../../utils/timeout") return { withTimeout: (promise) => original.call(this, name).withTimeout(promise, 5) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/withdraw/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(patch) { Object.assign(this.data, patch); };
(async () => {
  await page.loadWallet();
  assert.equal(page.data.loading, false);
  assert.ok(page.data.loadError);
  wallet.getMyWallet = async () => ({ wallet: { availableBalanceFen: 0 }, rules: { enabled: false } });
  await page.loadWallet();
  assert.equal(page.data.loadError, "");
  assert.equal(page.data.wallet.availableYuan, "0.00");
  resolveFirst({ wallet: { availableBalanceFen: 99999 }, rules: { enabled: true } });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(page.data.wallet.availableYuan, "0.00");
  assert.equal(page.data.rules.canApply, false);
  const formal = { formalMode: true, wallet: { _id: "formal-wallet-u", availableBalanceFen: 18000 }, rules: { enabled: true } };
  const pendingId = "client-pending-001";
  page.data.clientRequestId = pendingId;
  let request;
  wallet.getMyWallet = async () => formal;
  wallet.applyWithdraw = (input) => { request = input; return new Promise(() => {}); };
  await page.loadWallet();
  await page.submitConfirmed(10000, { id: "fixture-card", revision: 1 });
  assert.deepEqual([...stored.values()], [pendingId]);
  assert.equal(request.clientRequestId, pendingId);
  assert.equal(request.bankCardId, "fixture-card");
  assert.equal(request.bankCardRevision, 1);
  assert.equal(request.accountInfo, undefined);
  page.data.clientRequestId = "fresh-form-id";
  await page.loadWallet();
  assert.equal(page.data.clientRequestId, pendingId);
  assert.match(page.data.recoveryNotice, /沿用该申请编号/);
  wallet.getMyWallet = async ({ clientRequestId }) => {
    if (!clientRequestId) return formal;
    assert.equal(clientRequestId, pendingId);
    return { ...formal, wallet: { ...formal.wallet, availableBalanceFen: 8000 }, recoveredRequest: { status: "PENDING" } };
  };
  await page.loadWallet();
  assert.equal(stored.size, 0);
  assert.notEqual(page.data.clientRequestId, pendingId);
  assert.match(page.data.recoveryNotice, /上次申请已提交/);
  assert.equal(page.data.wallet.availableYuan, "80.00");
  console.log("Withdrawal wallet timeout, retry and late response: PASS");
})().catch((error) => { console.error(error); process.exitCode = 1; });
