const businessService = require("../../services/business");
const walletService = require("../../services/wallet");
const { fenToYuan } = require("../../utils/money");
const { formatDateTime } = require("../../utils/date");
const { settlementRuleView } = require("../../utils/withdrawal");
const { rewardText, REWARD_STATUS_TEXT } = require("../../config/business");

function money(value) { return fenToYuan(Number(value) || 0); }

Page({
  data: {
    tabs: [
      { value: "", label: "全部" },
      { value: "DIRECT_REWARD", label: "直属奖励" },
      { value: "CITY_UMBRELLA_REWARD", label: "市代伞下" },
      { value: "PROVINCE_UMBRELLA_REWARD", label: "省代伞下" },
      { value: "TEAM_REWARD", label: "季度团队奖" }
    ],
    activeType: "", loading: true, loadingMore: false, error: "", list: [], page: 1, hasMore: false,
    summary: {
      availableYuan: "0.00", pendingYuan: "0.00", settledYuan: "0.00",
      withdrawEnabled: false, canApply: false, zeroBalance: true, belowMinimum: false,
      minimumYuan: "100.00", shortfallYuan: "100.00", maximumRuleText: "不超过当前可申请结算额度",
      eligibilityMessage: "结算申请暂未开放"
    }
  },
  onLoad() { this.loadSummary(); this.loadRewards(true); },
  loadSummary() {
    return Promise.all([businessService.getMyDashboard(), walletService.getMyWallet({ page: 1, pageSize: 1 })]).then(([data, walletData]) => {
      const wallet = data.walletSummary || {}; const reward = data.rewardSummary || {};
      const rules = walletData.rules || {};
      const settlement = settlementRuleView(wallet.availableBalanceFen, rules);
      this.setData({ summary: Object.assign({}, settlement, { pendingYuan: money(reward.pendingAmountFen), settledYuan: money(reward.settledAmountFen), withdrawEnabled: rules.enabled === true }) });
    });
  },
  selectTab(event) { const activeType = event.currentTarget.dataset.value || ""; if (activeType === this.data.activeType) return; this.setData({ activeType }); this.loadRewards(true); },
  loadMore() { return this.loadRewards(false); },
  retry() { return this.loadRewards(true); },
  loadRewards(reset) {
    if (this.data.loadingMore || (!reset && !this.data.hasMore)) return Promise.resolve();
    const nextPage = reset ? 1 : this.data.page + 1;
    this.setData(reset ? { loading: true, error: "" } : { loadingMore: true });
    return businessService.listMyRewards({ rewardType: this.data.activeType, page: nextPage, pageSize: 15 }).then((result) => {
      const rows = (result.list || []).map((item) => {
        const detail = item.detail || {}; let detailText = item.description || "奖励已记入系统账本";
        if (item.rewardType === "DIRECT_REWARD" && detail.directOrderIndex) detailText = `第${detail.directOrderIndex}笔直属有效订单${detail.rateBps ? ` · ${detail.rateBps / 100}%` : ""}`;
        if (item.rewardType === "TEAM_REWARD" && detail.periodKey) detailText = `${detail.periodKey.replace("-Q", "年第")}季度${detail.rateBps ? ` · ${detail.rateBps / 100}%` : ""}`;
        return Object.assign({}, item, { typeText: rewardText(item.rewardType), amountYuan: money(item.amountFen), statusText: REWARD_STATUS_TEXT[item.status] || "处理中", createdAtText: formatDateTime(item.createdAt), detailText });
      });
      this.setData({ list: reset ? rows : this.data.list.concat(rows), page: result.page, hasMore: result.hasMore, loading: false, loadingMore: false });
    }).catch((error) => this.setData({ loading: false, loadingMore: false, error: error.message || "奖励明细加载失败" }));
  },
  openWithdraw() {
    if (!this.data.summary.canApply) return wx.showToast({ title: this.data.summary.eligibilityMessage || "当前暂不能申请结算", icon: "none" });
    wx.navigateTo({ url: "/pages/withdraw/index" });
  },
  openWallet() { wx.navigateTo({ url: "/pages/wallet/index" }); },
  openOrder(event) { const id = event.currentTarget.dataset.id; if (id) wx.navigateTo({ url: "/pages/order-detail/index?orderId=" + id }); }
});
