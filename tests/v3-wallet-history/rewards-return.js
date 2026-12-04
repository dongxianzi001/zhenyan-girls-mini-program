const assert = require("assert");
const Module = require("module");
let page;
const summaries = [], direct = [], team = [];
global.Page = (value) => { page = value; };
const business = { getMyDashboard: () => new Promise((resolve) => summaries.push(resolve)), listMyRewards: async () => ({ list: [], page: 1, hasMore: false }) };
const wallet = { getMyWallet: async () => ({ wallet: { availableBalanceFen: 0 }, rules: { enabled: false } }) };
const referral = {
  listMyV3SimulatedDirectRewards: () => new Promise((resolve) => direct.push(resolve)),
  listMyV3SimulatedTeamRewards: () => new Promise((resolve) => team.push(resolve))
};
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/business") return business;
    if (name === "../../services/wallet") return wallet;
    if (name === "../../services/referral") return referral;
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/rewards/index.js");
} finally { Module.prototype.require = original; }
page.setData = (patch) => Object.assign(page.data, patch);
async function main() {
  page.onLoad(); page.onShow();
  assert.strictEqual(summaries.length, 1);
  page.onShow();
  assert.strictEqual(summaries.length, 2);
  summaries[1]({ rewardSummary: { pendingAmountFen: 200 } });
  direct[1]({ list: [{ _id: "new", amountFen: 200 }], hasMore: false });
  team[1]({ list: [], hasMore: false });
  await new Promise((resolve) => setImmediate(resolve));
  summaries[0]({ rewardSummary: { pendingAmountFen: 100 } });
  direct[0]({ list: [{ _id: "old", amountFen: 100 }], hasMore: false });
  team[0]({ list: [], hasMore: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(page.data.summary.pendingYuan, "2.00");
  assert.strictEqual(page.data.simulatedDirect[0]._id, "new");
  assert.strictEqual(page.data.summary.canApply, false);
  console.log("Rewards refresh on return and ignore older responses");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
