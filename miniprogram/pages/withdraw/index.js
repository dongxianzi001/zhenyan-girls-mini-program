const walletService = require("../../services/wallet");
const { fenToYuan, yuanToFen } = require("../../utils/money");
const { createWithdrawClientRequestId, settlementRuleView, validateWithdrawAmount } = require("../../utils/withdrawal");
const { withTimeout } = require("../../utils/timeout");
const EMPTY_BANK_FORM = { payeeName: "", bankName: "", bankCardNo: "", phone: "", bankBranch: "" };

Page({
  data: {
    loading: true, loadError: "", submitting: false, submitted: false, recoveryNotice: "", wallet: {}, rules: {}, amountYuan: "", minimumYuan: "100.00", maximumYuan: "", clientRequestId: "",
    ...EMPTY_BANK_FORM, applicationRemark: "", bankCards: [], bankLabels: [], selectedCardIndex: -1,
    formalMode: false, bankError: "", bankBusy: false, bankReady: false, editingBank: false, editingCard: null
  },
  onLoad() { this.setData({ clientRequestId: createWithdrawClientRequestId() }); this.loadWallet(); },
  loadWallet() {
    const revision = this.walletRevision = (this.walletRevision || 0) + 1;
    this.setData({ loading: true, loadError: "" });
    const options = { page: 1, pageSize: 1 };
    return withTimeout(walletService.getMyWallet(options), 12000).then(async (data) => {
      if (revision !== this.walletRevision) return;
      const walletId = data.wallet && data.wallet._id;
      this.pendingKey = data.formalMode && walletId ? `v3PendingWithdraw:${walletId}` : "";
      const pendingId = this.pendingKey && wx.getStorageSync(this.pendingKey);
      if (typeof pendingId === "string" && /^[A-Za-z0-9_-]{8,50}$/.test(pendingId)) {
        data = await withTimeout(walletService.getMyWallet({ ...options, clientRequestId: pendingId }), 12000);
        if (revision !== this.walletRevision) return;
        if (!data.formalMode || data.wallet?._id !== walletId) throw new Error("提现身份已变化");
        if (data.recoveredRequest) {
          this.clearPending(pendingId);
          this.setData({ recoveryNotice: "上次申请已提交，请在钱包查看进度。", clientRequestId: createWithdrawClientRequestId() });
        } else {
          this.setData({ recoveryNotice: "上次申请结果未确认，重新提交将沿用该申请编号。", clientRequestId: pendingId });
        }
      }
      const wallet = data.wallet || {}; const rules = data.rules || {};
      const settlement = settlementRuleView(wallet.availableBalanceFen, rules);
      this.setData({ loading: false, formalMode: data.formalMode === true, wallet: Object.assign({}, wallet, { availableYuan: settlement.availableYuan }), rules: Object.assign({}, rules, settlement), minimumYuan: settlement.minimumYuan, maximumYuan: Number(rules.maximumAmountFen) > 0 ? fenToYuan(rules.maximumAmountFen) : "" });
      if (data.formalMode) this.loadBankCards();
    }).catch((error) => { if (revision === this.walletRevision) this.setData({ loading: false, loadError: error.code === "FORMAL_WALLET_UNAVAILABLE" ? error.message : "钱包信息加载失败，请重试" }); });
  },
  showBankCards(result) {
    const selected = result.selectedCardId || this.data.bankCards[this.data.selectedCardIndex]?.id;
    const bankCards = result.cards || [];
    const index = bankCards.findIndex((card) => card.id === selected);
    this.setData({ bankCards, bankReady: true, bankLabels: bankCards.map((card) => `${card.bankName} ${card.bankCardMasked}`),
      selectedCardIndex: index >= 0 ? index : bankCards.length ? 0 : -1 });
  },
  loadBankCards() { return this.updateBankCards(() => walletService.listBankCards()); },
  updateBankCards(request, closeEditor = false) {
    if (this.data.bankBusy) return;
    this.setData({ bankBusy: true, bankError: "" });
    return withTimeout(request(), 12000).then((result) => {
      this.showBankCards(result);
      if (closeEditor) this.closeBankEditor();
    }).catch((error) => this.setData({ bankError: error.message || "银行卡操作失败" }))
      .finally(() => this.setData({ bankBusy: false }));
  },
  selectBankCard(event) { this.setData({ selectedCardIndex: Number(event.detail.value) }); },
  addBankCard() { this.setData({ ...EMPTY_BANK_FORM, editingBank: true, editingCard: null }); },
  editBankCard() {
    const card = this.data.bankCards[this.data.selectedCardIndex];
    if (card) this.setData({ ...EMPTY_BANK_FORM, bankName: card.bankName, editingBank: true, editingCard: card });
  },
  closeBankEditor() { this.setData({ ...EMPTY_BANK_FORM, editingBank: false, editingCard: null }); },
  saveBankCard() {
    const { payeeName, bankName, bankCardNo, phone, bankBranch, editingCard } = this.data;
    return this.updateBankCards(() => walletService.saveBankCard({ accountInfo: { payeeName, bankName, bankCardNo, phone, bankBranch },
      ...(editingCard ? { bankCardId: editingCard.id, bankCardRevision: editingCard.revision } : {}) }), true);
  },
  removeBankCard() {
    const card = this.data.bankCards[this.data.selectedCardIndex];
    if (!card) return;
    wx.showModal({ title: "移除银行卡", content: "已提交的提现申请仍保留提交时的收款信息。", confirmText: "确认移除",
      success: ({ confirm }) => { if (confirm) this.updateBankCards(() => walletService.removeBankCard({ bankCardId: card.id, bankCardRevision: card.revision }), true); } });
  },
  inputAmount(event) { this.setData({ amountYuan: event.detail.value }); },
  inputPayeeName(event) { this.setData({ payeeName: event.detail.value }); },
  inputBankName(event) { this.setData({ bankName: event.detail.value }); },
  inputBankCardNo(event) { this.setData({ bankCardNo: event.detail.value }); },
  inputPhone(event) { this.setData({ phone: event.detail.value }); },
  inputBankBranch(event) { this.setData({ bankBranch: event.detail.value }); },
  inputRemark(event) { this.setData({ applicationRemark: event.detail.value }); },
  clearPending(id) {
    try {
      if (this.pendingKey && wx.getStorageSync(this.pendingKey) === id) wx.removeStorageSync(this.pendingKey);
    } catch (_) { /* The server can still confirm this saved request on return. */ }
  },
  submit() {
    if (this.data.loading || this.data.loadError || this.data.submitting || this.data.submitted || !this.data.rules.canApply) return wx.showToast({ title: this.data.rules.eligibilityMessage || "当前暂不能申请提现", icon: "none" });
    const amountFen = yuanToFen(this.data.amountYuan);
    const amountError = validateWithdrawAmount(amountFen, this.data.wallet.availableBalanceFen, this.data.rules);
    if (amountError) return wx.showToast({ title: amountError, icon: "none" });
    const card = this.data.bankCards[this.data.selectedCardIndex];
    if (!card || this.data.bankBusy || this.data.editingBank) return wx.showToast({ title: "请选择已保存的银行卡", icon: "none" });
    wx.showModal({
      title: "确认提现申请",
      content: `确认申请提现 ¥${fenToYuan(amountFen)}？提交后该金额将冻结，并进入平台审核。`,
      confirmText: "确认提交",
      success: ({ confirm }) => { if (confirm) this.submitConfirmed(amountFen, card); }
    });
  },
  submitConfirmed(amountFen, card) {
    if (this.data.submitting || this.data.submitted) return;
    const clientRequestId = this.data.clientRequestId;
    if (this.pendingKey) {
      try {
        const saved = wx.getStorageSync(this.pendingKey);
        if (saved && saved !== clientRequestId) return this.loadWallet();
        wx.setStorageSync(this.pendingKey, clientRequestId);
      } catch (_) {
        return wx.showToast({ title: "无法保存申请编号，请稍后重试", icon: "none" });
      }
    }
    this.setData({ submitting: true });
    return withTimeout(walletService.applyWithdraw({ amountFen, bankCardId: card.id, bankCardRevision: card.revision,
      applicationRemark: this.data.applicationRemark.trim(), clientRequestId }), 12000).then(() => {
      this.clearPending(clientRequestId);
      this.setData({ submitted: true });
      wx.showToast({ title: "提现申请已提交", icon: "success" });
      setTimeout(() => wx.navigateBack(), 600);
    }).catch((error) => {
      if (this.pendingKey) this.setData({ recoveryNotice: "如未确认提交结果，请在钱包查看，或使用同一申请重试。" });
      wx.showToast({ title: error.message || "提交失败", icon: "none" });
    }).finally(() => this.setData({ submitting: false }));
  }
});
