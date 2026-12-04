const walletService = require("../../services/wallet");
const { getCloudEnvironment } = require("../../utils/cloud");
const { fenToYuan } = require("../../utils/money");
const { formatDateTime } = require("../../utils/date");
const { isReleaseExperience, walletAmounts, withdrawalNumber } = require("../../utils/withdrawal");
const { withTimeout } = require("../../utils/timeout");

const STATUS_TEXT = { PENDING: "待审核", UNDER_REVIEW: "审核中", APPROVED: "审核通过", PAYING: "打款中", PAYMENT_FAILED: "打款失败待核对", RETURNED: "已核实未扣款，已解冻", REJECTED: "已驳回", PAID: "已打款", CANCELLED: "已取消" };
const RECORD_TEXT = { REWARD_SETTLE: "奖励入账", WITHDRAW_FREEZE: "提现冻结", WITHDRAW_RELEASE: "提现解冻", WITHDRAW_COMPLETE: "提现打款", ADMIN_ADJUST: "账本调整" };
const amountText = (item) => Number.isSafeInteger(item.amountFen) && item.amountFen >= 0 ? `¥${fenToYuan(item.amountFen)}` : "—";
function recordView(item, experience) {
  const requestId = item.withdrawRequestId || (experience && item.recordType === "WITHDRAW_FREEZE" ? item._id : "");
  return { ...item, amountText: amountText(item), createdAtText: formatDateTime(item.createdAt),
    typeText: RECORD_TEXT[item.recordType] || "钱包变动", directionText: item.recordType === "WITHDRAW_FREEZE" ? "" : item.direction === "IN" ? "+" : "-",
    requestId, requestNumber: requestId ? withdrawalNumber(requestId, experience) : "" };
}
function withdrawalView(item, experience) {
  return { ...item, amountText: amountText(item), createdAtText: formatDateTime(item.createdAt),
    completedAtText: item.externalPaidAt ? formatDateTime(item.externalPaidAt) : "", settlementNo: withdrawalNumber(item._id, experience),
    statusText: STATUS_TEXT[item.status] || "状态待确认" };
}
function simulatedAmount(item) { return Number.isSafeInteger(item.amountFen) && item.amountFen >= 0 ? "¥" + fenToYuan(item.amountFen) : "金额待核对"; }

Page({
  data: { loading: true, error: "", amounts: {}, records: [], withdrawals: [], recordPage: 1, withdrawPage: 1, formalWallet: false, showHistory: false, releaseExperience: false,
    hasMoreRecords: false, hasMoreWithdrawals: false, loadingMoreRecords: false, loadingMoreWithdrawals: false, moreError: "",
    showSimulations: false, simulations: [], simulationPage: 1, simulationHasMore: false, simulationLoading: false, simulationError: "",
    peerSimulations: [], peerPage: 1, peerHasMore: false, peerLoading: false, peerError: "",
    nationalMonth: "", nationalLoading: false, nationalError: "", nationalResult: null },
  onShow() {
    const environment = getCloudEnvironment();
    const releaseExperience = isReleaseExperience(environment);
    const showSimulations = !releaseExperience && environment?.valid === true && environment.environmentName === "test";
    this.setData({ showSimulations, releaseExperience });
    const wallet = this.loadWallet();
    if (!showSimulations) return wallet;
    return Promise.all([wallet, this.loadSimulations(true), this.loadPeerSimulations(true)]);
  },
  readWallet(options) {
    return this.data.showHistory ? walletService.getMyHistoricalWallet(options) : walletService.getMyWallet(options);
  },
  toggleHistory() {
    if (!this.data.formalWallet || this.data.releaseExperience) return;
    this.setData({ showHistory: !this.data.showHistory });
    return this.loadWallet();
  },
  selectNationalMonth(event) {
    const month = event.detail.value;
    return this.loadNationalMonth(month);
  },
  loadNationalMonth(month) {
    if (this.data.releaseExperience) return;
    const revision = this.nationalRevision = (this.nationalRevision || 0) + 1;
    this.setData({ nationalMonth: month, nationalLoading: true, nationalError: "", nationalResult: null });
    return withTimeout(walletService.getMySimulatedNationalReward(month), 12000).then((result) => {
      if (revision !== this.nationalRevision) return;
      if (!result || result.month !== month) throw new Error("月份不一致");
      this.setData({ nationalLoading: false, nationalResult: result.status === "COMPLETE" ? Object.assign({}, result, {
        poolAYuan: fenToYuan(result.poolAFen), poolBYuan: fenToYuan(result.poolBFen), totalYuan: fenToYuan(result.totalFen) }) : result });
    }).catch(() => { if (revision === this.nationalRevision) this.setData({ nationalLoading: false, nationalError: "模拟分红加载失败，请重试" }); });
  },
  retryNationalMonth() { if (this.data.nationalMonth && !this.data.nationalLoading) return this.loadNationalMonth(this.data.nationalMonth); },
  loadPeerSimulations(reset = false) {
    if (this.data.releaseExperience) return Promise.resolve();
    if (!reset && (this.data.peerLoading || !this.data.peerHasMore)) return Promise.resolve();
    const revision = this.peerRevision = (this.peerRevision || 0) + 1;
    const next = reset ? 1 : this.data.peerPage + 1;
    this.setData(Object.assign({ peerLoading: true, peerError: "" }, reset ? { peerSimulations: [], peerHasMore: false } : {}));
    return withTimeout(walletService.getMySimulatedPeerRewards({ page: next, pageSize: 20 }), 12000).then((data) => {
      if (revision !== this.peerRevision) return;
      const list = (data.list || []).map((item) => Object.assign({}, item, { amountText: simulatedAmount(item),
        sourceStatusText: item.sourceStatus === "VERIFIED" ? "来源已核验" : "来源待核验" }));
      const peerSimulations = reset ? list : this.data.peerSimulations.concat(list);
      this.setData({ peerSimulations, peerPage: next, peerHasMore: peerSimulations.length < Number(data.total), peerLoading: false });
    }).catch(() => { if (revision === this.peerRevision) this.setData({ peerLoading: false, peerError: "模拟平级奖加载失败，请重试" }); });
  },
  refreshPeerSimulations() { return this.loadPeerSimulations(true); },
  loadMorePeerSimulations() { return this.loadPeerSimulations(false); },
  loadSimulations(reset = false) {
    if (this.data.releaseExperience) return Promise.resolve();
    if (!reset && (this.data.simulationLoading || !this.data.simulationHasMore)) return Promise.resolve();
    const revision = this.simulationRevision = (this.simulationRevision || 0) + 1;
    const next = reset ? 1 : this.data.simulationPage + 1;
    this.setData(Object.assign({ simulationLoading: true, simulationError: "" }, reset ? { simulations: [], simulationHasMore: false } : {}));
    return withTimeout(walletService.getMySimulatedRewards({ page: next, pageSize: 20 }), 12000).then((data) => {
      if (revision !== this.simulationRevision) return;
      const list = (data.list || []).map((item) => Object.assign({}, item, { amountText: simulatedAmount(item),
        typeText: item.type === "DIRECT" ? "模拟直属奖" : item.type === "TEAM" ? "模拟团队奖" : "模拟奖励",
        simulationStatusText: item.simulationStatus === "COMPLETE" ? "模拟已完成" : item.simulationStatus === "PROCESSING" ? "模拟处理中" : "状态待核验" }));
      const simulations = reset ? list : this.data.simulations.concat(list);
      this.setData({ simulations, simulationPage: next, simulationHasMore: simulations.length < Number(data.total), simulationLoading: false });
    }).catch(() => { if (revision === this.simulationRevision) this.setData({ simulationLoading: false, simulationError: "模拟记录加载失败，请重试" }); });
  },
  refreshSimulations() { return this.loadSimulations(true); },
  loadMoreSimulations() { return this.loadSimulations(false); },
  loadWallet() {
    this.walletRevision = (this.walletRevision || 0) + 1;
    const revision = this.walletRevision;
    this.setData({ loading: true, error: "", moreError: "", loadingMoreRecords: false, loadingMoreWithdrawals: false });
    return withTimeout(this.readWallet({ page: 1, pageSize: 20 }), 12000).then((data) => {
      if (revision !== this.walletRevision) return;
      this.setData({
        amounts: walletAmounts(data),
        formalWallet: this.data.showHistory || data.formalMode === true,
        records: (data.records || []).map((item) => recordView(item, this.data.releaseExperience)),
        withdrawals: (data.withdrawals || []).map((item) => withdrawalView(item, this.data.releaseExperience)),
        recordPage: 1, withdrawPage: 1,
        hasMoreRecords: Number(data.total) > (data.records || []).length,
        hasMoreWithdrawals: Number(data.withdrawalTotal) > (data.withdrawals || []).length,
        loading: false
      });
    }).catch((error) => { if (revision === this.walletRevision) this.setData({ loading: false, error: error.message || "提现记录加载失败" }); });
  },
  loadMoreRecords() {
    if (!this.data.hasMoreRecords || this.data.loading || this.data.loadingMoreRecords) return Promise.resolve();
    const revision = this.walletRevision, next = this.data.recordPage + 1;
    this.setData({ loadingMoreRecords: true, moreError: "" });
    return withTimeout(this.readWallet({ page: next, pageSize: 20 }), 12000).then((data) => {
      if (revision !== this.walletRevision) return;
      const records = this.data.records.concat((data.records || []).map((item) => recordView(item, this.data.releaseExperience)));
      this.setData({ records, recordPage: next, hasMoreRecords: records.length < Number(data.total), loadingMoreRecords: false });
    }).catch(() => { if (revision === this.walletRevision) this.setData({ loadingMoreRecords: false, moreError: "流水加载失败，请重试" }); });
  },
  loadMoreWithdrawals() {
    if (!this.data.hasMoreWithdrawals || this.data.loading || this.data.loadingMoreWithdrawals) return Promise.resolve();
    const revision = this.walletRevision, next = this.data.withdrawPage + 1;
    this.setData({ loadingMoreWithdrawals: true, moreError: "" });
    return withTimeout(this.readWallet({ page: 1, pageSize: 20, withdrawPage: next }), 12000).then((data) => {
      if (revision !== this.walletRevision) return;
      const withdrawals = this.data.withdrawals.concat((data.withdrawals || []).map((item) => withdrawalView(item, this.data.releaseExperience)));
      this.setData({ withdrawals, withdrawPage: next, hasMoreWithdrawals: withdrawals.length < Number(data.withdrawalTotal), loadingMoreWithdrawals: false });
    }).catch(() => { if (revision === this.walletRevision) this.setData({ loadingMoreWithdrawals: false, moreError: "历史申请加载失败，请重试" }); });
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
