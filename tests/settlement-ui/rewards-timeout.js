const assert = require("assert");
const Module = require("module");
let page;
let environmentName = "test";
const pending = [];
const delayed = () => new Promise((resolve) => pending.push(resolve));
const business = { getMyDashboard: delayed, listMyRewards: delayed };
const wallet = { getMyWallet: delayed };
const referral = { listMyV3SimulatedDirectRewards: delayed, listMyV3SimulatedTeamRewards: delayed };
global.Page = (value) => { page = value; };
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/business") return business;
    if (name === "../../services/wallet") return wallet;
    if (name === "../../services/referral") return referral;
    if (name === "../../config/environment") return { resolveCurrentEnvironment: () => ({ environmentName }) };
    if (name === "../../utils/timeout") return { withTimeout: (promise) => original.call(this, name).withTimeout(promise, 5) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/rewards/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(patch) { Object.assign(this.data, patch); };
(async () => {
  await Promise.all([page.loadSummary(), page.loadRewards(true), page.loadSimulatedDirect(), page.loadSimulatedTeam()]);
  assert.equal(page.data.summaryLoading, false);
  assert.ok(page.data.summaryError);
  assert.equal(page.data.loading, false);
  assert.ok(page.data.error);
  for (const kind of ["Direct", "Team"]) {
    assert.equal(page.data[`simulated${kind}Loading`], false);
    assert.ok(page.data[`simulated${kind}Error`]);
  }
  business.getMyDashboard = async () => ({ rewardSummary: {} });
  business.listMyRewards = async () => ({ list: [], page: 1, hasMore: false });
  wallet.getMyWallet = async () => ({ wallet: {}, rules: { enabled: false } });
  referral.listMyV3SimulatedDirectRewards = referral.listMyV3SimulatedTeamRewards = async () => ({ list: [], hasMore: false });
  await Promise.all([page.loadSummary(), page.retry(), page.retrySimulatedDirect(), page.retrySimulatedTeam()]);
  assert.equal(page.data.summaryError, "");
  assert.equal(page.data.error, "");
  assert.equal(page.data.simulatedDirectError, "");
  assert.equal(page.data.simulatedTeamError, "");
  pending.forEach((resolve) => resolve({ list: [{ amountFen: 99999 }], rewardSummary: { pendingAmountFen: 99999 }, wallet: { availableBalanceFen: 99999 }, rules: { enabled: true } }));
  await Promise.resolve(); await Promise.resolve();
  assert.equal(page.data.list.length, 0);
  assert.equal(page.data.simulatedDirect.length, 0);
  assert.equal(page.data.simulatedTeam.length, 0);
  assert.equal(page.data.summary.withdrawEnabled, false);
  environmentName = "production";
  const testOnlyCall = () => { throw new Error("Formal rewards called a TEST endpoint"); };
  business.getMyDashboard = business.listMyRewards = testOnlyCall;
  referral.listMyV3SimulatedDirectRewards = referral.listMyV3SimulatedTeamRewards = testOnlyCall;
  wallet.getMyWallet = async ({ rewardCreditsOnly, page: number, pageSize }) => {
    assert.equal(rewardCreditsOnly, true);
    return { formalMode: true, rewardCreditsOnly: true, wallet: { availableBalanceFen: 18000, frozenBalanceFen: 10000 }, rules: { enabled: true, minimumAmountFen: 10000 },
      total: 16, records: pageSize === 1 ? [] : [{ _id: `credit-${number}`, rewardType: "TEAM", amountFen: 18000 }] };
  };
  await page.onLoad();
  assert.equal(page.data.formalMode, true);
  assert.equal(page.data.summary.availableYuan, "180.00");
  assert.equal(page.data.summary.frozenYuan, "100.00");
  assert.equal(page.data.summary.canApply, true);
  assert.equal(page.data.list[0].typeText, "团队奖励");
  await page.loadMore();
  assert.deepStrictEqual(page.data.list.map((row) => row._id), ["credit-1", "credit-2"]);
  assert.equal(page.data.hasMore, false);
  wallet.getMyWallet = async () => ({ formalMode: true, records: [{ _id: "freeze", recordType: "WITHDRAW_FREEZE", amountFen: 10000 }] });
  await page.retry();
  assert.ok(page.data.error);
  assert.ok(!page.data.list.some((row) => row._id === "freeze"));
  wallet.getMyWallet = async () => ({ wallet: { availableBalanceFen: 99999 }, rules: { enabled: true }, records: [] });
  await page.refreshRewards();
  assert.ok(page.data.summaryError);
  assert.ok(page.data.error);
  console.log("Rewards timeout, retry and late responses: PASS");
})().catch((error) => { console.error(error); process.exitCode = 1; });
