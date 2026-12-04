const assert = require("assert");
const Module = require("module");
let page;
let formal = false;
global.Page = (definition) => { page = definition; };
const business = { getUiPreviewState: () => ({ enabled: false }), getMyDashboard: async () => ({
  profile: { identityLevel: "PROVINCE", nickname: "member" }, quarterProgress: {}, walletSummary: {}, rewardSummary: {}, orderSummary: { counts: {} }, teamSummary: {},
  referrerSummary: { nickname: "legacy-referrer", identityLevel: "PROVINCE" }
}) };
const user = { ensureCurrentUserReady: async () => ({ user: { status: "active", nickname: "V3 member", phone: "13812345678", inviteCode: "CODE1234" }, v3Member: { identityLevel: "MEMBER" } }) };
const admin = { getAdminStatus: async () => ({ isAdmin: false }) };
const referral = { getMyV3Growth: async () => ({ identityLevel: "MEMBER", lifetimePerformanceFen: 995000, processedQualifiedDirectCount: 2 }) };
const wallet = { getMyWallet: async () => { throw new Error("TEST unexpectedly read the formal wallet"); } };
let orderSummaryCalls = 0;
const order = { getMyOrderSummary: async () => { orderSummaryCalls++; return { formalOrderSummary: true, counts: { PAID: 2, REFUND: 1 } }; } };
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/business-data-source") return business;
    if (name === "../../services/user") return user;
    if (name === "../../services/admin") return admin;
    if (name === "../../services/referral") return referral;
    if (name === "../../services/wallet") return wallet;
    if (name === "../../services/order") return order;
    if (name === "../../config/environment") return { resolveCurrentEnvironment: () => ({ valid: true, environmentName: formal ? "production" : "test" }) };
    return originalRequire.apply(this, arguments);
  };
  require("../../miniprogram/pages/mine/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (patch) { Object.assign(this.data, patch); };
const originalDashboard = business.getMyDashboard;
page.loadMineData().then(async () => {
  assert.strictEqual(page.data.profile.identityText, "普通会员");
  assert.strictEqual(page.data.v3Growth.qualifiedCount, 2);
  const originalGrowth = referral.getMyV3Growth;
  referral.getMyV3Growth = async () => { throw new Error("growth unavailable"); };
  await page.loadMineData();
  assert.strictEqual(page.data.profile.identityText, "暂不可用");
  assert.strictEqual(page.data.v3Growth, null);
  referral.getMyV3Growth = originalGrowth;
  assert.strictEqual(page.data.dashboardAvailable, true);
  business.getMyDashboard = async () => { throw new Error("legacy dashboard unavailable"); };
  await page.loadMineData();
  assert.strictEqual(page.data.loadError, "");
  assert.strictEqual(page.data.initialLoading, false);
  assert.strictEqual(page.data.dashboardAvailable, false);
  assert.strictEqual(page.data.profile.nickname, "V3 member");
  assert.strictEqual(page.data.profile.maskedPhone, "138****5678");
  assert.strictEqual(page.data.profile.identityText, "普通会员");
  assert.strictEqual(page.data.v3Growth.qualifiedCount, 2);
  business.getMyDashboard = originalDashboard;
  await page.loadMineData();
  assert.strictEqual(page.data.dashboardAvailable, true);
  assert.strictEqual(page.data.profile.nickname, "member");
  assert.strictEqual(page.data.isAdmin, false);
  admin.getAdminStatus = async () => ({ isAdmin: true });
  await page.loadMineData();
  assert.strictEqual(page.data.isAdmin, true);
  const view = require("fs").readFileSync(require("path").join(__dirname, "../../miniprogram/pages/mine/index.wxml"), "utf8");
  assert.ok(!view.includes("{{referrer.nickname}}"));
  assert.ok(view.includes("我的团队"));
  assert.doesNotMatch(view, /\bV3\b/, "The member center must not display an internal version label");
  assert.match(view, /<button class="service-item contact-item" open-type="contact">/);
  const memberViews = [
    "growth-center/index.wxml", "team-members/index.wxml", "team-member-detail/index.wxml",
    "v3-team-member-detail/index.wxml", "v3-team-member-detail/index.json", "team-orders/index.wxml",
    "v3-team-orders/index.wxml", "v3-team-orders/index.json", "team/index.wxml", "wallet/index.wxml", "rewards/index.wxml"
  ];
  for (const file of memberViews) {
    const memberView = require("fs").readFileSync(require("path").join(__dirname, "../../miniprogram/pages", file), "utf8");
    assert.doesNotMatch(memberView, /\bV[23]\b/, file);
  }
  assert.ok(view.includes("历史收益暂不可用"));
  assert.ok(view.includes("orderSummaryAvailable && item.count"));
  assert.strictEqual(orderSummaryCalls, 0);
  formal = true;
  let testCalls = 0;
  business.getMyDashboard = admin.getAdminStatus = async () => { testCalls += 1; return originalDashboard(); };
  const requests = [];
  wallet.getMyWallet = async (input) => {
    requests.push(input);
    return { formalMode: true, pendingRewardFen: 3000, wallet: { availableBalanceFen: 18000, frozenBalanceFen: 10000 }, rules: { enabled: true, minimumAmountFen: 10000 } };
  };
  await page.loadMineData();
  assert.strictEqual(testCalls, 0);
  assert.deepStrictEqual(requests, [{ page: 1, pageSize: 1, rewardCreditsOnly: true, includePending: true }]);
  assert.strictEqual(page.data.formalMode, true);
  assert.strictEqual(orderSummaryCalls, 1);
  assert.strictEqual(page.data.orderSummaryAvailable, true);
  assert.strictEqual(page.data.orderEntries.find((entry) => entry.status === "PAID").count, 2);
  assert.strictEqual(page.data.orderEntries.find((entry) => entry.status === "REFUND").count, 1);
  assert.deepStrictEqual(page.data.formalWallet, { availableText: "¥180.00", pendingText: "¥30.00", inProgressText: "¥100.00" });
  assert.strictEqual(page.data.profile.nickname, "V3 member");
  assert.strictEqual(page.data.isAdmin, false);
  assert.match(view, /class="section-card income-card wallet-overview" data-url="\/pages\/rewards\/index"/);
  wallet.getMyWallet = async () => ({ formalMode: true, wallet: { availableBalanceFen: 9999, frozenBalanceFen: 0 }, rules: { enabled: true } });
  await page.loadMineData();
  assert.deepStrictEqual(page.data.formalWallet, { availableText: "¥99.99", pendingText: "—", inProgressText: "¥0.00" });
  order.getMyOrderSummary = async () => ({ counts: { PAID: 99 } });
  wallet.getMyWallet = async () => ({ wallet: { availableBalanceFen: 99999 }, rules: { enabled: true } });
  await page.loadMineData();
  assert.strictEqual(page.data.formalWallet, null);
  assert.strictEqual(page.data.orderSummaryAvailable, false);
  assert.strictEqual(page.data.orderEntries.find((entry) => entry.status === "PAID").count, 0);
  console.log("V3 mine identity isolation tests passed");
}).catch((error) => { console.error(error); process.exitCode = 1; });
