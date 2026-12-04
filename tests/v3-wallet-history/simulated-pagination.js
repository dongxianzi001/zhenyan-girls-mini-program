const assert = require("assert");
const Module = require("module");
let page;
let failDirectPageTwo = true;
const calls = [];
global.Page = (value) => { page = value; };
const referral = {
  async listMyV3SimulatedDirectRewards({ page: number }) {
    calls.push(`direct-${number}`);
    if (number === 2 && failDirectPageTwo) throw new Error("network");
    return { list: [{ _id: `direct-${number}`, amountFen: 123 }], hasMore: number === 1 };
  },
  async listMyV3SimulatedTeamRewards({ page: number }) {
    calls.push(`team-${number}`);
    return { list: [{ _id: `team-${number}`, amountFen: 456 }], hasMore: number === 1 };
  }
};
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/referral") return referral;
    if (name === "../../services/business" || name === "../../services/wallet") return {};
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/rewards/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(values) { Object.assign(this.data, values); };
async function main() {
  await Promise.all([page.loadSimulatedDirect(), page.loadSimulatedTeam()]);
  assert.strictEqual(page.data.simulatedDirect[0].amountText, "模拟 ¥1.23");
  assert.strictEqual(page.data.simulatedTeam[0].amountText, "模拟 ¥4.56");
  await page.moreSimulatedDirect();
  assert.strictEqual(page.data.simulatedDirectPage, 1);
  assert.strictEqual(page.data.simulatedDirect.length, 1);
  assert.ok(page.data.simulatedDirectError);
  failDirectPageTwo = false;
  await page.retrySimulatedDirect();
  assert.deepStrictEqual(page.data.simulatedDirect.map((item) => item._id), ["direct-1", "direct-2"]);
  assert.strictEqual(page.data.simulatedDirectHasMore, false);
  await page.moreSimulatedTeam();
  assert.deepStrictEqual(page.data.simulatedTeam.map((item) => item._id), ["team-1", "team-2"]);
  assert.strictEqual(page.data.simulatedTeamHasMore, false);
  await page.moreSimulatedDirect();
  assert.deepStrictEqual(calls, ["direct-1", "team-1", "direct-2", "direct-2", "team-2"]);
  console.log("V3 simulated reward pagination and retry tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
