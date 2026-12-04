const orderService = require("../../services/order");
const cloud = require("../../utils/cloud");
const { withTimeout } = require("../../utils/timeout");

function pad(value) {
  return String(value).padStart(2, "0");
}

function getNowParts() {
  // The submitted timestamp carries +08:00, so the default must use the
  // same timezone even when the device is configured elsewhere.
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return {
    date: now.getUTCFullYear() + "-" + pad(now.getUTCMonth() + 1) + "-" + pad(now.getUTCDate()),
    time: pad(now.getUTCHours()) + ":" + pad(now.getUTCMinutes())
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
    choosingProof: false,
    uploading: false,
    submitting: false,
    submitted: false,
    declarationUncertain: false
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
    const revision = this.paymentLoadRevision = (this.paymentLoadRevision || 0) + 1;
    this.setData({ state: "loading", message: "" });
    withTimeout(orderService.getPaymentInfo(this.orderId), 12000).then((result) => {
      if (revision !== this.paymentLoadRevision) return;
      const config = result.paymentConfig || {};
      const environment = cloud.getCloudEnvironment?.();
      const test = config.testOnly === true && environment?.valid === true && environment.environmentName === "test"
        && result.order?.fundDomain !== "FORMAL" && result.order?.isTestData !== false && !config.qrCodeImage;
      const formal = config.testOnly === false && config.fundDomain === "FORMAL" && environment?.valid === true
        && environment.environmentName === "production" && environment.envId === "cloud1-d0gg4j781065160fc"
        && result.order?.fundDomain === "FORMAL" && result.order.isTestData === false
        && (config.declarationOnly === true ? !config.qrCodeImage
          : typeof config.qrCodeImage === "string" && config.qrCodeImage.startsWith(`cloud://${environment.envId}.`));
      if (!test && !formal) {
        this.setData({ state: "error", message: "付款信息不可用，请联系管理员", order: null, paymentConfig: null, submitted: false });
        return;
      }
      this.setData({ state: "success", order: result.order, paymentConfig: config, submitted: result.order && result.order.status === "PAYMENT_REVIEW" });
    }).catch((error) => {
      if (revision !== this.paymentLoadRevision) return;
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
    if (this.data.choosingProof || this.data.uploading || this.data.submitting || this.data.submitted || this.data.declarationUncertain) return;
    this.setData({ choosingProof: true });
    wx.chooseImage({
      count: 1,
      sizeType: ["compressed"],
      sourceType: ["album", "camera"],
      success: (result) => {
        const filePath = result.tempFilePaths && result.tempFilePaths[0];
        if (!filePath) return;
        this.setData({ uploading: true });
        const extension = (filePath.match(/\.([a-zA-Z0-9]+)$/) || [])[1] || "jpg";
        withTimeout(cloud.uploadFile({
          cloudPath: "payment-proofs/" + this.orderId + "/" + Date.now() + "." + extension.toLowerCase(),
          filePath
        }), 30000).then((uploadResult) => {
          if (!uploadResult || !uploadResult.fileID) throw new Error("上传未返回文件标识");
          this.setData({ proofImage: uploadResult.fileID });
        }).catch(() => {
          wx.showToast({ title: "付款凭证上传失败", icon: "none" });
        }).finally(() => this.setData({ uploading: false }));
      },
      complete: () => this.setData({ choosingProof: false })
    });
  },
  removeProof() {
    if (this.data.choosingProof || this.data.uploading || this.data.submitting || this.data.declarationUncertain) return;
    this.setData({ proofImage: "" });
  },
  submitDeclaration() {
    if (this.data.submitted) {
      this.openOrder();
      return;
    }
    if (this.data.choosingProof || this.data.uploading) {
      wx.showToast({ title: "付款凭证正在上传，请稍候", icon: "none" });
      return;
    }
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
    const normalizedNo = thirdPartyTransactionNo.replace(/\s+/g, "").toUpperCase();
    if (this.data.paymentConfig?.testOnly !== false && !/^TEST_TX_\S+$/.test(normalizedNo)) {
      wx.showToast({ title: "测试单号须以 TEST_TX_ 开头", icon: "none" });
      return;
    }
    if (this.data.paymentConfig?.testOnly === false && (!normalizedNo || normalizedNo.startsWith("TEST_TX_"))) {
      wx.showToast({ title: "请输入实际付款交易单号", icon: "none" });
      return;
    }
    if (this.data.submitting) return;
    this.setData({ submitting: true });
    const declaration = this.pendingDeclaration || {
      orderId: this.orderId,
      payerName,
      thirdPartyTransactionNo,
      paymentTime: this.data.paymentDate + "T" + this.data.paymentTime + ":00+08:00",
      proofImage: this.data.proofImage,
      confirmed: true
    };
    withTimeout(orderService.submitPaymentDeclaration(declaration), 12000).then(() => {
      this.pendingDeclaration = null;
      this.paymentLoadRevision = (this.paymentLoadRevision || 0) + 1;
      this.setData({ submitted: true, declarationUncertain: false });
      getApp().globalData.orderListNeedsRefresh = true;
      wx.showToast({ title: "已提交，等待核款", icon: "success" });
      setTimeout(() => this.openOrder(), 500);
    }).catch((error) => {
      if (error && (error.orderStage === "CALL_FUNCTION_FAILED" || error.code === "REQUEST_TIMEOUT" || error.code === "INTERNAL_ERROR" || error.code === "PAYMENT_DECLARATION_ALREADY_EXISTS")) {
        this.pendingDeclaration = declaration;
        this.setData({ declarationUncertain: true });
        wx.showToast({ title: "请查看订单核对申报状态", icon: "none" });
      } else {
        if (error?.code === "THIRD_PARTY_TRANSACTION_CONFLICT") {
          this.pendingDeclaration = null;
          this.setData({ declarationUncertain: false });
        }
        wx.showToast({ title: error && error.message || "付款申报提交失败", icon: "none" });
      }
    }).finally(() => this.setData({ submitting: false }));
  },
  openOrder() {
    wx.redirectTo({ url: "/pages/order-detail/index?orderId=" + encodeURIComponent(this.orderId),
      fail: () => wx.showToast({ title: this.data.submitted ? "申报已提交，请点击查看订单" : "无法打开订单，请稍后重试", icon: "none" }) });
  }
});
