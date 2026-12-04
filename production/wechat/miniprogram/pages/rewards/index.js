const businessService = require("../../services/business");
const walletService = require("../../services/wallet");
const referralService = require("../../services/referral");
const { fenToYuan } = require("../../utils/money");
const { formatDateTime } = require("../../utils/date");
const { settlementRuleView, isReleaseExperience, walletAmounts } = require("../../utils/withdrawal");
const { withTimeout } = require("../../utils/timeout");
const { rewardText, REWARD_STATUS_TEXT } = require("../../config/business");
const { resolveCurrentEnvironment } = require("../../config/environment");

const FORMAL_REWARD_TEXT = { DIRECT: "直属奖励", TEAM: "团队奖励", PEER: "平级奖励", NATIONAL: "全国分红" };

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
    formalMode: false, releaseExperience: false, activeType: "", loading: true, loadingMore: false, error: "", list: [], page: 1, hasMore: false,
    simulatedTeam: [], simulatedTeamError: "", simulatedTeamLoading: true, simulatedTeamPage: 0, simulatedTeamHasMore: false,
    simulatedDirect: [], simulatedDirectError: "", simulatedDirectLoading: true, simulatedDirectPage: 0, simulatedDirectHasMore: false,
    summaryLoading: true, summaryError: "",
    summary: {
      availableYuan: "0.00", pendingYuan: "0.00", settledYuan: "0.00",
      withdrawEnabled: false, canApply: false, zeroBalance: true, belowMinimum: false,
      minimumYuan: "100.00", shortfallYuan: "100.00", maximumRuleText: "不超过当前可申请结算额度",
      eligibilityMessage: "提现申请暂未开放"
    }
  },
  onLoad() {
    const environment = resolveCurrentEnvironment();
    this.setData({ formalMode: environment.environmentName === "production", releaseExperience: isReleaseExperience(environment) });
    return this.refreshRewards();
  },
  onShow() {
    const refresh = this.hasShown ? this.refreshRewards() : undefined;
    this.hasShown = true;
    return refresh;
  },
  refreshRewards() {
    const requests = [this.loadSummary(), this.loadRewards(true)];
    if (!this.data.formalMode && !this.data.releaseExperience) requests.push(this.loadSimulatedTeam(), this.loadSimulatedDirect());
    return Promise.all(requests);
  },
  loadSimulatedDirect() { return this.loadSimulated("Direct", true); },
  loadSimulatedTeam() { return this.loadSimulated("Team", true); },
  moreSimulatedDirect() { return this.loadSimulated("Direct", false); },
  moreSimulatedTeam() { return this.loadSimulated("Team", false); },
  retrySimulatedDirect() { return this.loadSimulated("Direct", this.data.simulatedDirectPage === 0); },
  retrySimulatedTeam() { return this.loadSimulated("Team", this.data.simulatedTeamPage === 0); },
  loadSimulated(kind, reset) {
    if (this.data.formalMode || this.data.releaseExperience) return Promise.resolve();
    const key = `simulated${kind}`;
    if (!reset && (this.data[`${key}Loading`] || !this.data[`${key}HasMore`])) return Promise.resolve();
    const page = reset ? 1 : this.data[`${key}Page`] + 1;
    const revisionKey = `${key}Revision`;
    const revision = this[revisionKey] = (this[revisionKey] || 0) + 1;
    this.setData(Object.assign({ [`${key}Loading`]: true, [`${key}Error`]: "" }, reset ? { [key]: [], [`${key}Page`]: 0, [`${key}HasMore`]: false } : {}));
    const request = kind === "Direct" ? referralService.listMyV3SimulatedDirectRewards : referralService.listMyV3SimulatedTeamRewards;
    return withTimeout(request({ page, pageSize: 10 }), 12000).then((result) => {
      if (this[revisionKey] !== revision) return;
      const rows = (result.list || []).map((item) => Object.assign({}, item, {
        amountText: Number.isSafeInteger(item.amountFen) && item.amountFen >= 0 ? "模拟 ¥" + fenToYuan(item.amountFen) : "金额待核对"
      }));
      this.setData({ [key]: reset ? rows : this.data[key].concat(rows), [`${key}Page`]: page,
        [`${key}HasMore`]: result.hasMore === true, [`${key}Loading`]: false });
    }).catch(() => {
      if (this[revisionKey] === revision) this.setData({ [`${key}Loading`]: false, [`${key}Error`]: "加载失败，点击重试" });
    });
  },
  loadSummary() {
    const revision = this.summaryRevision = (this.summaryRevision || 0) + 1;
    this.setData({ summaryLoading: true, summaryError: "" });
    const formal = this.data.formalMode;
    const useWallet = formal || this.data.releaseExperience;
    const dashboard = useWallet ? Promise.resolve({}) : businessService.getMyDashboard();
    return withTimeout(Promise.all([dashboard, walletService.getMyWallet({ page: 1, pageSize: 1, rewardCreditsOnly: useWallet, includePending: formal })]), 12000).then(([data, walletData]) => {
      if (revision !== this.summaryRevision) return;
      if (formal && walletData.formalMode !== true) throw new Error("正式钱包响应异常");
      const wallet = walletData.wallet || {}; const reward = data.rewardSummary || {};
      const rules = walletData.rules || {};
      const settlement = settlementRuleView(wallet.availableBalanceFen, rules);
      this.setData({ summary: Object.assign({}, settlement, walletAmounts(walletData), { pendingYuan: money(reward.pendingAmountFen), settledYuan: money(reward.settledAmountFen),
        frozenYuan: money(wallet.frozenBalanceFen), withdrawEnabled: rules.enabled === true }), summaryLoading: false });
    }).catch((error) => { if (revision === this.summaryRevision) this.setData({ summaryLoading: false, summaryError: error.code === "FORMAL_WALLET_UNAVAILABLE" ? error.message : "结算摘要暂时无法读取，点击重试" }); });
  },
  selectTab(event) { const activeType = event.currentTarget.dataset.value || ""; if (activeType === this.data.activeType) return; this.setData({ activeType }); this.loadRewards(true); },
  loadMore() { return this.loadRewards(false); },
  retry() { return this.loadRewards(true); },
  loadRewards(reset) {
    if (!reset && (this.data.loading || this.data.loadingMore || !this.data.hasMore)) return Promise.resolve();
    const revision = this.rewardRevision = (this.rewardRevision || 0) + 1;
    const nextPage = reset ? 1 : this.data.page + 1;
    this.setData(reset ? { loading: true, loadingMore: false, error: "" } : { loadingMore: true });
    const formal = this.data.formalMode;
    const useWallet = formal || this.data.releaseExperience;
    const request = useWallet ? walletService.getMyWallet({ rewardCreditsOnly: true, page: nextPage, pageSize: 15, includeRewardSource: formal })
      : businessService.listMyRewards({ rewardType: this.data.activeType, page: nextPage, pageSize: 15 });
    return withTimeout(request, 12000).then((result) => {
      if (revision !== this.rewardRevision) return;
      if (useWallet) {
        if ((formal && result.formalMode !== true) || result.rewardCreditsOnly !== true) throw new Error("奖励明细暂不可用");
        const rows = (result.records || []).map((item) => ({ _id: item._id,
          typeText: FORMAL_REWARD_TEXT[item.rewardType] || "奖励入账",
          detailText: item.orderSuffix ? `来源订单尾号 ${item.orderSuffix}` : item.settlementDate ? `结算期 ${item.settlementDate}` : "",
          amountText: Number.isSafeInteger(item.amountFen) && item.amountFen >= 0 ? `+¥${fenToYuan(item.amountFen)}` : "—", status: "SETTLED", statusText: "已入账",
          createdAtText: formatDateTime(item.createdAt) }));
        this.setData({ list: reset ? rows : this.data.list.concat(rows), page: nextPage,
          hasMore: nextPage * 15 < Number(result.total), loading: false, loadingMore: false });
        return;
      }
      const rows = (result.list || []).map((item) => {
        const detail = item.detail || {}; let detailText = item.description || "奖励已记入系统账本";
        if (item.rewardType === "DIRECT_REWARD" && detail.directOrderIndex) detailText = `第${detail.directOrderIndex}笔直属有效订单${detail.rateBps ? ` · ${detail.rateBps / 100}%` : ""}`;
        if (item.rewardType === "TEAM_REWARD" && detail.periodKey) detailText = `${detail.periodKey.replace("-Q", "年第")}季度${detail.rateBps ? ` · ${detail.rateBps / 100}%` : ""}`;
        return Object.assign({}, item, { typeText: rewardText(item.rewardType), amountYuan: money(item.amountFen), statusText: REWARD_STATUS_TEXT[item.status] || "处理中", createdAtText: formatDateTime(item.createdAt), detailText });
      });
      this.setData({ list: reset ? rows : this.data.list.concat(rows), page: result.page, hasMore: result.hasMore, loading: false, loadingMore: false });
    }).catch((error) => {
      if (revision === this.rewardRevision) this.setData({ loading: false, loadingMore: false, error: error.message || "奖励明细加载失败" });
    });
  },
  openWithdraw() {
    if (!this.data.formalMode) {
      if (this.data.summaryLoading || this.data.summaryError) return wx.showToast({ title: "钱包信息尚未加载", icon: "none" });
      if (!this.data.summary.canApply) return wx.showToast({ title: this.data.summary.eligibilityMessage || "当前暂不能申请提现", icon: "none" });
    }
    wx.navigateTo({ url: "/pages/withdraw/index" });
  },
  openWallet() { wx.navigateTo({ url: "/pages/wallet/index" }); },
  openOrder(event) { const id = event.currentTarget.dataset.id; if (id) wx.navigateTo({ url: "/pages/order-detail/index?orderId=" + id }); }
});
