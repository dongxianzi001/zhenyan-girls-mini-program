const walletService = require("../../services/wallet");
const { fenToYuan, yuanToFen } = require("../../utils/money");
const { createWithdrawClientRequestId, settlementRuleView, validateWithdrawAmount } = require("../../utils/withdrawal");

Page({
  data: {
    loading: true, submitting: false, wallet: {}, rules: {}, amountYuan: "", minimumYuan: "100.00", maximumYuan: "", clientRequestId: "",
    payeeName: "", bankName: "", bankCardNo: "", phone: "", bankBranch: "", applicationRemark: ""
  },
  onLoad() { this.setData({ clientRequestId: createWithdrawClientRequestId() }); this.loadWallet(); },
  loadWallet() {
    this.setData({ loading: true });
    return walletService.getMyWallet({ page: 1, pageSize: 1 }).then((data) => {
      const wallet = data.wallet || {}; const rules = data.rules || {};
      const settlement = settlementRuleView(wallet.availableBalanceFen, rules);
      this.setData({ loading: false, wallet: Object.assign({}, wallet, { availableYuan: settlement.availableYuan }), rules: Object.assign({}, rules, settlement), minimumYuan: settlement.minimumYuan, maximumYuan: Number(rules.maximumAmountFen) > 0 ? fenToYuan(rules.maximumAmountFen) : "" });
      if (!rules.enabled) wx.showToast({ title: "结算申请暂未开放", icon: "none" });
    }).catch((error) => { this.setData({ loading: false }); wx.showToast({ title: error.message || "加载失败", icon: "none" }); });
  },
  inputAmount(event) { this.setData({ amountYuan: event.detail.value }); },
  inputPayeeName(event) { this.setData({ payeeName: event.detail.value }); },
  inputBankName(event) { this.setData({ bankName: event.detail.value }); },
  inputBankCardNo(event) { this.setData({ bankCardNo: event.detail.value }); },
  inputPhone(event) { this.setData({ phone: event.detail.value }); },
  inputBankBranch(event) { this.setData({ bankBranch: event.detail.value }); },
  inputRemark(event) { this.setData({ applicationRemark: event.detail.value }); },
  submit() {
    if (this.data.submitting || !this.data.rules.canApply) return wx.showToast({ title: this.data.rules.eligibilityMessage || "当前暂不能申请结算", icon: "none" });
    const amountFen = yuanToFen(this.data.amountYuan);
    const amountError = validateWithdrawAmount(amountFen, this.data.wallet.availableBalanceFen, this.data.rules);
    if (amountError) return wx.showToast({ title: amountError, icon: "none" });
    const accountInfo = {
      payeeName: this.data.payeeName.trim(), bankName: this.data.bankName.trim(), bankCardNo: this.data.bankCardNo.trim(),
      phone: this.data.phone.trim(), bankBranch: this.data.bankBranch.trim()
    };
    if (!accountInfo.payeeName || !accountInfo.bankName || !accountInfo.bankCardNo || !accountInfo.phone) return wx.showToast({ title: "请完整填写银行收款信息", icon: "none" });
    wx.showModal({
      title: "确认结算申请",
      content: `确认申请结算 ¥${fenToYuan(amountFen)}？提交后该金额将冻结，并进入平台审核。`,
      confirmText: "确认提交",
      success: ({ confirm }) => { if (confirm) this.submitConfirmed(amountFen, accountInfo); }
    });
  },
  submitConfirmed(amountFen, accountInfo) {
    if (this.data.submitting) return;
    this.setData({ submitting: true });
    walletService.applyWithdraw({ amountFen, accountInfo, applicationRemark: this.data.applicationRemark.trim(), clientRequestId: this.data.clientRequestId }).then(() => {
      wx.showToast({ title: "结算申请已提交", icon: "success" });
      setTimeout(() => wx.navigateBack(), 600);
    }).catch((error) => wx.showToast({ title: error.message || "提交失败", icon: "none" })).finally(() => this.setData({ submitting: false }));
  }
});
