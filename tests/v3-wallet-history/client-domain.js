const assert = require("node:assert/strict");
const Module = require("node:module");

let environment;
let reply;
const calls = [];
let bootstraps = 0;
const cloud = {
  getCloudEnvironment: () => environment,
  callFunction: async (request) => { calls.push(request.data.action); return { result: { success: true, data: reply } }; }
};
const user = { ensureCurrentUserReady: async () => { bootstraps++; } };
const original = Module.prototype.require;
let wallet;
try {
  Module.prototype.require = function (name) {
    if (name === "../utils/cloud") return cloud;
    if (name === "./user") return user;
    return original.apply(this, arguments);
  };
  wallet = require("../../miniprogram/services/wallet");
} finally {
  Module.prototype.require = original;
}

async function main() {
  const test = { valid: true, environmentName: "test" };
  const production = { valid: true, environmentName: "production" };
  const oldWallet = { wallet: { availableBalanceFen: 10000 }, rules: { enabled: true } };
  const formalWallet = { ...oldWallet, formalMode: true };

  environment = test;
  reply = formalWallet;
  await assert.rejects(wallet.getMyWallet(), { code: "WALLET_DOMAIN_MISMATCH" });
  reply = oldWallet;
  assert.equal(await wallet.getMyWallet({ action: "applyWithdraw" }), oldWallet);
  await assert.rejects(wallet.applyWithdraw({ accountInfo: { bankCardNo: "synthetic" } }), { code: "WITHDRAW_DISABLED" });
  assert.equal(bootstraps, 2);
  assert.deepEqual(calls, ["getMyWallet", "getMyWallet"]);

  environment = production;
  await assert.rejects(wallet.getMyWallet(), { code: "WALLET_DOMAIN_MISMATCH" });
  assert.equal(await wallet.getMyHistoricalWallet(), oldWallet);
  reply = formalWallet;
  assert.equal(await wallet.getMyWallet(), formalWallet);
  reply = { ...formalWallet, experienceMode: true, isTestData: true, fundDomain: "TEST_SIMULATION" };
  await assert.rejects(wallet.getMyWallet(), { code: "WALLET_DOMAIN_MISMATCH" });
  reply = formalWallet;
  await assert.rejects(wallet.getMyHistoricalWallet(), { code: "WALLET_DOMAIN_MISMATCH" });
  reply = { accepted: true };
  assert.equal(await wallet.applyWithdraw({ amountFen: 10000 }), reply);
  environment = { ...production, valid: false };
  await assert.rejects(wallet.applyWithdraw({ amountFen: 10000 }), { code: "WITHDRAW_DISABLED" });
  assert.equal(calls.filter((action) => action === "applyWithdraw").length, 1);
  console.log("Wallet client rejects mismatched funds modes and only submits withdrawals from a valid formal runtime");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
