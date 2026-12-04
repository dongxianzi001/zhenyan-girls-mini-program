const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const Module = require("node:module");

let definition;
let environment;
const requests = [];
global.Page = (page) => { definition = page; };
const wallet = {
  async getMyWallet() { throw new Error("wallet temporarily unavailable"); },
  async getMySimulatedRewards() { requests.push("week"); return { list: [], total: 0 }; },
  async getMySimulatedPeerRewards() { requests.push("peer"); return { list: [], total: 0 }; }
};
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/wallet") return wallet;
    if (name === "../../utils/cloud") return { getCloudEnvironment: () => environment };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/wallet/index.js");
} finally { Module.prototype.require = original; }

function openPage() {
  return Object.assign({}, definition, {
    data: structuredClone(definition.data),
    setData(patch) { Object.assign(this.data, patch); }
  });
}

async function main() {
  environment = { valid: true, environmentName: "production" };
  const formal = openPage();
  assert.equal(formal.data.showSimulations, false);
  await formal.onShow();
  assert.equal(formal.data.showSimulations, false);
  assert.deepEqual(requests, []);

  environment = { valid: true, environmentName: "test" };
  const test = openPage();
  await test.onShow();
  assert.equal(test.data.showSimulations, true);
  assert.equal(test.data.error, "wallet temporarily unavailable");
  assert.deepEqual(requests, ["week", "peer"]);
  assert.equal(test.data.simulationError, "");
  assert.equal(test.data.peerError, "");

  const template = readFileSync(require.resolve("../../miniprogram/pages/wallet/index.wxml"), "utf8");
  assert.equal((template.match(/wx:if="{{showSimulations}}"/g) || []).length, 3);
  console.log("Wallet simulation panels use TEST runtime and load independently of wallet history");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
