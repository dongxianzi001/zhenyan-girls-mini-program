const orderService = require("../../services/order");
const cloud = require("../../utils/cloud");

function pad(value) {
  return String(value).padStart(2, "0");
}

function getNowParts() {
  const now = new Date();
  return {
    date: now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate()),
    time: pad(now.getHours()) + ":" + pad(now.getMinutes())
  };
}

Page({
  data: {
    state: "loading",
    message: "",
    order: null,
    paymentConfig: null,
    payerName: "",
    thirdPartyTransactionNo: "",
    paymentDate: "",
    paymentTime: "",
    proofImage: "",
    uploading: false,
    submitting: false
  },
  onLoad(options) {
    this.orderId = String(options.orderId || "").trim();
    const now = getNowParts();
    this.setData({ paymentDate: now.date, paymentTime: now.time });
    this.loadPaymentInfo();
  },
  loadPaymentInfo() {
    if (!this.orderId) {
      this.setData({ state: "error", message: "订单参数无效" });
      return;
    }
    this.setData({ state: "loading", message: "" });
    orderService.getPaymentInfo(this.orderId).then((result) => {
      const config = result.paymentConfig || {};
      if (!config.qrCodeImage) {
        this.setData({ state: "error", message: "暂未配置收款二维码，请联系客服" });
        return;
      }
      this.setData({ state: "success", order: result.order, paymentConfig: config });
    }).catch((error) => {
      this.setData({ state: "error", message: error.message || "付款信息加载失败" });
    });
  },
  inputPayerName(event) {
    this.setData({ payerName: event.detail.value });
  },
  inputThirdPartyTransactionNo(event) {
    this.setData({ thirdPartyTransactionNo: event.detail.value });
  },
  changeDate(event) {
    this.setData({ paymentDate: event.detail.value });
  },
  changeTime(event) {
    this.setData({ paymentTime: event.detail.value });
  },
  chooseProof() {
    if (this.data.uploading) return;
    wx.chooseImage({
      count: 1,
      sizeType: ["compressed"],
      sourceType: ["album", "camera"],
      success: (result) => {
        const filePath = result.tempFilePaths && result.tempFilePaths[0];
        if (!filePath) return;
        this.setData({ uploading: true });
        const extension = (filePath.match(/\.([a-zA-Z0-9]+)$/) || [])[1] || "jpg";
        cloud.uploadFile({
          cloudPath: "payment-proofs/" + this.orderId + "/" + Date.now() + "." + extension.toLowerCase(),
          filePath
        }).then((uploadResult) => {
          this.setData({ proofImage: uploadResult.fileID || "" });
        }).catch(() => {
          wx.showToast({ title: "付款凭证上传失败", icon: "none" });
        }).finally(() => this.setData({ uploading: false }));
      }
    });
  },
  removeProof() {
    this.setData({ proofImage: "" });
  },
  submitDeclaration() {
    const payerName = this.data.payerName.trim();
    if (!payerName) {
      wx.showToast({ title: "请填写付款人姓名", icon: "none" });
      return;
    }
    const thirdPartyTransactionNo = this.data.thirdPartyTransactionNo.trim();
    if (!thirdPartyTransactionNo) {
      wx.showToast({ title: "请填写第三方交易单号", icon: "none" });
      return;
    }
    if (this.data.submitting) return;
    this.setData({ submitting: true });
    orderService.submitPaymentDeclaration({
      orderId: this.orderId,
      payerName,
      thirdPartyTransactionNo,
      paymentTime: this.data.paymentDate + "T" + this.data.paymentTime + ":00+08:00",
      proofImage: this.data.proofImage,
      confirmed: true
    }).then(() => {
      getApp().globalData.orderListNeedsRefresh = true;
      wx.showToast({ title: "已提交，等待核款", icon: "success" });
      setTimeout(() => wx.redirectTo({ url: "/pages/order-detail/index?orderId=" + this.orderId }), 500);
    }).catch((error) => {
      wx.showToast({ title: error.message || "付款申报提交失败", icon: "none" });
    }).finally(() => this.setData({ submitting: false }));
  }
});
