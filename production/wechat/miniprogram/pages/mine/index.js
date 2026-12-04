const adminService = require("../../services/admin");
const businessService = require("../../services/business-data-source");
const userService = require("../../services/user");
const referralService = require("../../services/referral");
const walletService = require("../../services/wallet");
const orderService = require("../../services/order");
const { fenToYuan, fenToReadableCurrency, fenToCompactCurrency } = require("../../utils/money");
const { formatDateTime } = require("../../utils/date");
const { withTimeout } = require("../../utils/timeout");
const { levelText, rewardText } = require("../../config/business");
const { resolveCurrentEnvironment } = require("../../config/environment");
const { isReleaseExperience, walletAmounts } = require("../../utils/withdrawal");

const REFRESH_INTERVAL = 30000;
const PREVIEW_OPTIONS = [{ value: "empty", label: "空团队" }, { value: "small", label: "小团队" }, { value: "mature", label: "成熟团队" }];
function money(value) { return fenToYuan(Number(value) || 0); }
function maskedPhone(value) { const phone = String(value || ""); return phone.length >= 7 ? phone.slice(0, 3) + "****" + phone.slice(-4) : ""; }

Page({
  data: {
    isAdmin: false, adminExpanded: false, initialLoading: true, loadError: "", isInactive: false, dashboardAvailable: false,
    formalMode: false, releaseExperience: false, formalWallet: null, orderSummaryAvailable: false,
    profile: { nickname: "微信用户", identityText: "普通会员", settlementText: "普通会员", maskedPhone: "", inviteCode: "" },
    quarter: { periodText: "本季度", performanceText: "¥0", nextLevelText: "区代", nextThresholdText: "10万元", remainingText: "10万元", completionPercent: 0 },
    wallet: { availableYuan: "0.00" }, rewards: { pendingYuan: "0.00", settledYuan: "0.00", categories: [] },
    orderEntries: [
      { status: "PENDING_PAYMENT", label: "待付款", icon: "pay", count: 0 },
      { status: "PAYMENT_REVIEW", label: "付款审核中", icon: "review", count: 0 },
      { status: "PAID", label: "待发货", icon: "box", count: 0 },
      { status: "SHIPPED", label: "待收货", icon: "truck", count: 0 },
      { status: "RECEIVED", label: "已完成", icon: "done", count: 0 },
      { status: "REFUND", label: "售后/退款", icon: "refund", count: 0 }
    ],
    team: { quarterPerformanceText: "¥0", effectiveOrderCount: 0, directCount: 0, teamCount: 0 }, referrer: null, v3Growth: null,
    services: [
      { label: "收货地址", icon: "address", url: "/pages/address-list/index" },
      { label: "邀请二维码", icon: "qr", url: "/pages/referral/index", activeRequired: true },
      { label: "我的资料", icon: "profile", url: "/pages/profile/index" },
      { label: "收益中心", icon: "income", url: "/pages/rewards/index" },
      { label: "提现记录", icon: "withdraw", url: "/pages/wallet/index" },
      { label: "奖励规则", icon: "rules", url: "/pages/growth-center/index" },
      { label: "付款记录", icon: "payment", url: "/pages/order-list/index?status=PAYMENT_REVIEW" }
    ],
    preview: { available: false, scenario: "", options: PREVIEW_OPTIONS }
  },
  onLoad() { this.syncPreviewState(); this.loadMineData(); },
  onShow() {
    this.syncTabBar();
    const revision = userService.getProfileRevision ? userService.getProfileRevision() : 0;
    if (revision !== (this.profileRevision || 0)) {
      this.profileRevision = revision;
      this.loadedAt = 0;
      if (this.mineLoadPromise) { this.mineLoadPromise.finally(() => this.loadMineData({ silent: true })); return; }
    }
    if (!this.loadedAt || Date.now() - this.loadedAt >= REFRESH_INTERVAL) this.loadMineData({ silent: true });
  },
  syncTabBar() { const tabBar = this.getTabBar && this.getTabBar(); if (tabBar) tabBar.setSelected("/pages/mine/index"); },
  syncPreviewState() {
    const app = getApp(); const environment = app && app.globalData && app.globalData.cloudEnvironment || {};
    this.setData({ preview: Object.assign({ options: PREVIEW_OPTIONS, environmentLabel: environment.label || "--", envVersion: environment.envVersion || "", envIdText: environment.environmentName === "test" ? "TEST" : environment.environmentName === "production" ? "PRODUCTION" : "--" }, businessService.getUiPreviewState()) });
  },
  selectPreviewScenario(event) {
    const scenario = event.currentTarget.dataset.scenario;
    if (!businessService.setUiPreviewScenario(scenario)) return;
    this.loadedAt = 0;
    this.syncPreviewState();
    this.loadMineData();
    wx.showToast({ title: "预览场景已切换", icon: "none" });
  },
  loadMineData(options) {
    if (this.mineLoadPromise) return this.mineLoadPromise;
    const silent = options && options.silent === true && !this.data.initialLoading;
    if (!silent) this.setData({ initialLoading: true, loadError: "" });
    const environment = resolveCurrentEnvironment();
    const formal = environment.valid && environment.environmentName === "production";
    const releaseExperience = isReleaseExperience(environment);
    const previewState = businessService.getUiPreviewState();
    const userReady = previewState.enabled ? Promise.resolve() : withTimeout(userService.ensureCurrentUserReady(), 12000);
    this.mineLoadPromise = userReady.catch(() => {
      const error = new Error("用户资料初始化失败，请重新加载");
      error.code = "USER_BOOTSTRAP_FAILED";
      throw error;
    }).then(async (bootstrap) => {
      const [overview, admin, growth, orderSummary] = await Promise.allSettled([
        formal ? withTimeout(walletService.getMyWallet({ page: 1, pageSize: 1, rewardCreditsOnly: true, includePending: true }), 12000)
          : releaseExperience ? null : withTimeout(businessService.getMyDashboard(), 12000),
        formal || releaseExperience ? null : withTimeout(adminService.getAdminStatus(), 12000),
        previewState.enabled ? null : withTimeout(referralService.getMyV3Growth(), 12000),
        formal || releaseExperience ? withTimeout(orderService.getMyOrderSummary(), 12000) : null
      ]);
      const overviewData = overview.status === "fulfilled" ? overview.value : null;
      const dashboardAvailable = !formal && !!overviewData;
      const data = dashboardAvailable ? overviewData : {};
      const walletData = formal && overviewData?.formalMode === true ? overviewData : null;
      const balance = walletData?.wallet;
      const formalWallet = balance ? walletAmounts(walletData) : null;
      const bootstrapUser = bootstrap && bootstrap.user || {};
      const profile = data.profile || { nickname: bootstrapUser.nickname || "微信用户", avatarUrl: bootstrapUser.avatarUrl || "",
        inviteCode: bootstrapUser.inviteCode || "", maskedPhone: maskedPhone(bootstrapUser.phone) };
      const progress = data.quarterProgress || {};
      const v3Growth = growth.status === "fulfilled" ? growth.value : null;
      const v3Level = v3Growth?.identityLevel;
      const wallet = releaseExperience ? {} : data.walletSummary || {};
      const reward = releaseExperience ? {} : data.rewardSummary || {};
      const team = data.teamSummary || {};
      const counts = formal
        ? (orderSummary.status === "fulfilled" && orderSummary.value?.formalOrderSummary === true ? orderSummary.value.counts : null)
        : releaseExperience ? (orderSummary.status === "fulfilled" ? orderSummary.value?.counts : null) : data.orderSummary?.counts;
      const period = progress.periodKey ? String(progress.periodKey).replace("-Q", "年第") + "季度" : "本季度";
      this.loadedAt = Date.now();
      this.setData({
        isAdmin: admin.status === "fulfilled" && admin.value?.isAdmin === true,
        formalMode: formal, releaseExperience, formalWallet,
        dashboardAvailable, orderSummaryAvailable: !!counts,
        isInactive: previewState.enabled ? profile.participantStatus === "INACTIVE" : !!(bootstrap && bootstrap.user && bootstrap.user.status !== "active"),
        profile: Object.assign({}, profile, { identityText: v3Level ? levelText(v3Level) : (previewState.enabled ? levelText(profile.identityLevel) : "暂不可用") }),
        v3Growth: v3Growth ? { lifetimeText: money(v3Growth.lifetimePerformanceFen), qualifiedCount: v3Growth.processedQualifiedDirectCount, directCount: v3Growth.directCount } : null,
        quarter: { periodText: period, performanceText: fenToReadableCurrency(progress.performanceFen), nextLevelText: progress.highestReached ? "最高结算等级" : levelText(progress.nextLevel), nextThresholdText: fenToCompactCurrency(progress.nextThresholdFen), remainingText: fenToCompactCurrency(progress.remainingFen), completionPercent: Number(progress.completionPercent) || 0, highestReached: progress.highestReached === true },
        wallet: { availableYuan: money(wallet.availableBalanceFen), frozenYuan: money(wallet.frozenBalanceFen) },
        rewards: { pendingYuan: money(reward.pendingAmountFen), settledYuan: money(reward.settledAmountFen), categories: (reward.categories || []).map((item) => ({ rewardType: item.rewardType, label: item.rewardType === "DIRECT_REWARD" ? "直属奖励" : rewardText(item.rewardType), amountYuan: money(Number(item.pendingAmountFen || 0) + Number(item.settledAmountFen || 0)) })) },
        orderEntries: this.data.orderEntries.map((item) => Object.assign({}, item, { count: Number(counts?.[item.status] || 0) })),
        team: { quarterPerformanceText: fenToReadableCurrency(team.quarterPerformanceFen), effectiveOrderCount: Number(team.effectiveOrderCount || 0), directCount: Number(team.directCount || 0), teamCount: Number(team.teamCount || 0) },
        referrer: data.referrerSummary ? Object.assign({}, data.referrerSummary, { identityText: levelText(data.referrerSummary.identityLevel), boundAtText: formatDateTime(data.referrerSummary.boundAt) }) : null,
        initialLoading: false, loadError: ""
      });
    }).catch((error) => this.setData({ initialLoading: false, loadError: error.message || "经营数据加载失败" })).finally(() => { this.mineLoadPromise = null; });
    return this.mineLoadPromise;
  },
  openOrders(event) { const status = event.currentTarget.dataset.status || ""; wx.navigateTo({ url: "/pages/order-list/index" + (status ? "?status=" + status : "") }); },
  navigate(event) {
    if (event.currentTarget.dataset.activeRequired && this.data.isInactive) return wx.showToast({ title: "当前账号已退出经营体系", icon: "none" });
    const url = event.currentTarget.dataset.url; if (url) wx.navigateTo({ url });
  },
  copyInviteCode() { if (this.data.isInactive) return wx.showToast({ title: "当前账号已退出经营体系", icon: "none" }); const value = this.data.profile.inviteCode; if (value) wx.setClipboardData({ data: value }); },
  copyReferrerPhone() { const value = this.data.referrer && this.data.referrer.contactPhone; if (value) wx.setClipboardData({ data: value }); },
  toggleAdmin() { if (this.data.isAdmin) this.setData({ adminExpanded: !this.data.adminExpanded }); }
});
