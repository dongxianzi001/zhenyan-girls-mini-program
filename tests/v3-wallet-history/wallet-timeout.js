const assert = require("assert");
const Module = require("module");
let page;
const pending = [];
const never = () => new Promise((resolve) => pending.push(resolve));
const wallet = { getMyWallet: never, getMySimulatedRewards: never, getMySimulatedPeerRewards: never, getMySimulatedNationalReward: never };
global.Page = (value) => { page = value; };
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/wallet") return wallet;
    if (name === "../../utils/timeout") return { withTimeout: (promise) => original.call(this, name).withTimeout(promise, 5) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/wallet/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(patch) { Object.assign(this.data, patch); };
(async () => {
  await Promise.all([page.loadWallet(), page.loadSimulations(true), page.loadPeerSimulations(true), page.loadNationalMonth("2026-11")]);
  assert.strictEqual(page.data.loading, false); assert.ok(page.data.error);
  assert.strictEqual(page.data.simulationLoading, false); assert.ok(page.data.simulationError);
  assert.strictEqual(page.data.peerLoading, false); assert.ok(page.data.peerError);
  assert.strictEqual(page.data.nationalLoading, false); assert.ok(page.data.nationalError);
  pending.forEach((resolve) => resolve({ list: [], month: "2026-11", wallet: {}, rules: {} }));
  await Promise.resolve(); await Promise.resolve();
  assert.ok(page.data.error); assert.ok(page.data.simulationError); assert.ok(page.data.peerError); assert.ok(page.data.nationalError);
  wallet.getMySimulatedNationalReward = async () => ({ month: "2026-11", status: "NOT_RECORDED" });
  await page.retryNationalMonth();
  assert.strictEqual(page.data.nationalError, ""); assert.strictEqual(page.data.nationalResult.status, "NOT_RECORDED");
  console.log("Wallet read timeouts stop loading and allow retry without stale updates");
})().catch((error) => { console.error(error); process.exitCode = 1; });
