const walletService = require("../../services/wallet");
const { fenToYuan } = require("../../utils/money");
const { formatDateTime } = require("../../utils/date");
const { settlementNumber, settlementRuleView } = require("../../utils/withdrawal");

const STATUS_TEXT = { PENDING: "待审核", UNDER_REVIEW: "审核中", APPROVED: "待打款", REJECTED: "已驳回", PAID: "已完成", CANCELLED: "已取消" };
const RECORD_TEXT = { REWARD_SETTLE: "奖励结算记录", WITHDRAW_FREEZE: "结算申请额度冻结", WITHDRAW_RELEASE: "冻结额度已释放", WITHDRAW_COMPLETE: "外部打款已确认", ADMIN_ADJUST: "奖励数字调整" };

Page({
  data: { loading: true, error: "", wallet: {}, rules: {}, records: [], withdrawals: [] },
  onShow() { this.loadWallet(); },
  loadWallet() {
    if (this.loadingPromise) return this.loadingPromise;
    this.setData({ loading: true, error: "" });
    this.loadingPromise = walletService.getMyWallet({ page: 1, pageSize: 20 }).then((data) => {
      const wallet = data.wallet || {};
      const settlement = settlementRuleView(wallet.availableBalanceFen, data.rules);
      this.setData({
        wallet: Object.assign({}, wallet, { availableYuan: fenToYuan(wallet.availableBalanceFen), frozenYuan: fenToYuan(wallet.frozenBalanceFen) }),
        rules: Object.assign({}, data.rules || {}, settlement),
        records: (data.records || []).map((item) => Object.assign({}, item, { amountYuan: fenToYuan(item.amountFen), createdAtText: formatDateTime(item.createdAt), typeText: RECORD_TEXT[item.recordType] || "结算额度变更", directionText: item.direction === "IN" ? "+" : "-" })),
        withdrawals: (data.withdrawals || []).map((item) => Object.assign({}, item, { amountYuan: fenToYuan(item.amountFen), createdAtText: formatDateTime(item.createdAt), completedAtText: item.externalPaidAt ? formatDateTime(item.externalPaidAt) : "", settlementNo: settlementNumber(item._id), statusText: STATUS_TEXT[item.status] || "处理中" })),
        loading: false
      });
    }).catch((error) => this.setData({ loading: false, error: error.message || "结算信息加载失败" }));
    return this.loadingPromise.finally(() => { this.loadingPromise = null; });
  },
  openWithdraw() {
    if (!this.data.rules.canApply) return wx.showToast({ title: this.data.rules.eligibilityMessage || "当前暂不能申请结算", icon: "none" });
    wx.navigateTo({ url: "/pages/withdraw/index" });
  },
  cancelWithdraw(event) {
    const withdrawId = event.currentTarget.dataset.id;
    if (!withdrawId) return;
    wx.showModal({ title: "取消结算申请", content: "取消后冻结额度将恢复为可申请结算金额。", success: ({ confirm }) => {
      if (!confirm) return;
      wx.showLoading({ title: "处理中" });
      walletService.cancelWithdraw(withdrawId).then(() => { wx.showToast({ title: "已取消", icon: "success" }); return this.loadWallet(); }).catch((error) => wx.showToast({ title: error.message || "取消失败", icon: "none" })).finally(() => wx.hideLoading());
    } });
  }
});
