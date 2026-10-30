const adminService = require("../../services/admin");
const businessService = require("../../services/business-data-source");
const userService = require("../../services/user");
const { fenToYuan, fenToReadableCurrency, fenToCompactCurrency } = require("../../utils/money");
const { formatDateTime } = require("../../utils/date");
const { levelText, rewardText } = require("../../config/business");

const REFRESH_INTERVAL = 30000;
const PREVIEW_OPTIONS = [{ value: "empty", label: "空团队" }, { value: "small", label: "小团队" }, { value: "mature", label: "成熟团队" }];
function money(value) { return fenToYuan(Number(value) || 0); }

Page({
  data: {
    isAdmin: false, adminExpanded: false, initialLoading: true, loadError: "", isInactive: false,
    profile: { nickname: "微信用户", identityText: "普通会员", settlementText: "普通会员", maskedPhone: "", inviteCode: "" },
    quarter: { periodText: "本季度", performanceText: "¥0", nextLevelText: "区代", nextThresholdText: "10万元", remainingText: "10万元", completionPercent: 0 },
    wallet: { availableYuan: "0.00" }, rewards: { pendingYuan: "0.00", settledYuan: "0.00", categories: [] },
    orderEntries: [
      { status: "PENDING_PAYMENT", label: "待付款", icon: "pay", count: 0 },
      { status: "PAYMENT_REVIEW", label: "付款审核中", icon: "review", count: 0 },
      { status: "PAID", label: "待发货", icon: "box", count: 0 },
      { status: "SHIPPED", label: "待收货", icon: "truck", count: 0 },
      { status: "RECEIVED", label: "已完成", icon: "done", count: 0 },
      { status: "REFUND", label: "售后/退款", icon: "refund", count: 0, refund: true }
    ],
    team: { quarterPerformanceText: "¥0", effectiveOrderCount: 0, directCount: 0, teamCount: 0 }, referrer: null,
    services: [
      { label: "收货地址", icon: "address", url: "/pages/address-list/index" },
      { label: "邀请二维码", icon: "qr", url: "/pages/referral/index", activeRequired: true },
      { label: "我的资料", icon: "profile", url: "/pages/profile/index" },
      { label: "收益中心", icon: "income", url: "/pages/rewards/index" },
      { label: "结算记录", icon: "withdraw", url: "/pages/wallet/index" },
      { label: "奖励规则", icon: "rules", url: "/pages/growth-center/index" },
      { label: "付款记录", icon: "payment", url: "/pages/order-list/index?status=PAYMENT_REVIEW" },
      { label: "售后服务", icon: "service", url: "/pages/order-list/index" },
      { label: "人员顶替", icon: "replacement", url: "/pages/replacement-apply/index", activeRequired: true }
    ],
    preview: { available: false, scenario: "", options: PREVIEW_OPTIONS }
  },
  onLoad() { this.syncPreviewState(); this.loadMineData(); },
  onShow() { this.syncTabBar(); if (!this.loadedAt || Date.now() - this.loadedAt >= REFRESH_INTERVAL) this.loadMineData({ silent: true }); },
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
    const previewState = businessService.getUiPreviewState();
    const userReady = previewState.enabled ? Promise.resolve() : userService.ensureCurrentUserReady();
    this.mineLoadPromise = userReady.catch(() => {
      const error = new Error("用户资料初始化失败，请重新加载");
      error.code = "USER_BOOTSTRAP_FAILED";
      throw error;
    }).then(() => Promise.allSettled([businessService.getMyDashboard(), adminService.getAdminStatus()])).then((results) => {
      if (results[0].status !== "fulfilled") throw results[0].reason;
      const data = results[0].value || {}; const profile = data.profile || {}; const progress = data.quarterProgress || {};
      const wallet = data.walletSummary || {}; const reward = data.rewardSummary || {}; const counts = data.orderSummary && data.orderSummary.counts || {}; const team = data.teamSummary || {};
      const period = progress.periodKey ? String(progress.periodKey).replace("-Q", "年第") + "季度" : "本季度";
      this.loadedAt = Date.now();
      this.setData({
        isAdmin: results[1].status === "fulfilled" && results[1].value.isAdmin === true,
        isInactive: profile.participantStatus === "INACTIVE",
        profile: Object.assign({}, profile, { identityText: levelText(profile.identityLevel), settlementText: levelText(profile.settlementLevel) }),
        quarter: { periodText: period, performanceText: fenToReadableCurrency(progress.performanceFen), nextLevelText: progress.highestReached ? "最高结算等级" : levelText(progress.nextLevel), nextThresholdText: fenToCompactCurrency(progress.nextThresholdFen), remainingText: fenToCompactCurrency(progress.remainingFen), completionPercent: Number(progress.completionPercent) || 0, highestReached: progress.highestReached === true },
        wallet: { availableYuan: money(wallet.availableBalanceFen), frozenYuan: money(wallet.frozenBalanceFen) },
        rewards: { pendingYuan: money(reward.pendingAmountFen), settledYuan: money(reward.settledAmountFen), categories: (reward.categories || []).map((item) => ({ rewardType: item.rewardType, label: item.rewardType === "DIRECT_REWARD" ? "直属奖励" : rewardText(item.rewardType), amountYuan: money(Number(item.pendingAmountFen || 0) + Number(item.settledAmountFen || 0)) })) },
        orderEntries: this.data.orderEntries.map((item) => Object.assign({}, item, { count: item.refund ? Number(counts.REFUND || 0) : Number(counts[item.status] || 0) })),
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
