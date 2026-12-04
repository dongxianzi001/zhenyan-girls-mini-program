const adminService = require("../../services/admin");
const { withTimeout } = require("../../utils/timeout");

const TASK_NAMES = { LIFETIME: "终身业绩", DIRECT_RECRUIT: "合格直属", DIRECT_SIMULATION: "模拟直属奖励", NATIONAL_SIMULATION: "模拟全国销售", MARKET_SIMULATION: "模拟市场" };

function getErrorMessage(error) {
  const messages = {
    ADMIN_FORBIDDEN: "当前账号无管理权限",
    ORDER_NOT_FOUND: "订单不存在",
    INVALID_ORDER_STATUS: "订单状态已变化，请刷新",
    INVALID_SHIPPING_INFO: "请填写物流公司和物流单号",
    INTERNAL_ERROR: "操作失败，请稍后重试"
  };
  return messages[error && error.code] || error && error.message || "操作失败，请稍后重试";
}

Page({
  data: {
    state: "loading",
    message: "",
    order: null,
    receiptTasks: null,
    actionLoading: false,
    paymentReviewVersion: "",
    showRejectForm: false,
    rejectReason: "",
    showShippingForm: false,
    company: "",
    trackingNo: ""
  },
  onLoad(options) {
    this.orderId = String(options.orderId || "").trim();
    this.loadOrder();
  },
  loadOrder() {
    if (!this.orderId) {
      this.setData({ state: "error", message: "订单参数无效" });
      return;
    }
    this.setData({ state: "loading", message: "" });
    return withTimeout(adminService.getOrderDetail(this.orderId), 12000).then((result) => {
      this.setData({
        state: "success",
        order: result.order,
        receiptTasks: Array.isArray(result.receiptTasks) ? result.receiptTasks.map((task) => ({
          kind: task.kind,
          label: TASK_NAMES[task.kind] || "未知待办",
          statusText: task.status === "DONE" ? "已处理" : task.status === "PENDING" ? "待处理" : "状态待核对",
          errorCode: task.status === "PENDING" ? task.lastErrorCode || "" : ""
        })) : null,
        paymentReviewVersion: result.paymentReviewVersion || "",
        showRejectForm: false,
        showShippingForm: false
      });
    }).catch((error) => {
      this.setData({ state: "error", message: getErrorMessage(error) });
    });
  },
  showShippingForm() {
    this.setData({ showShippingForm: true });
  },
  processReceipt() {
    const order = this.data.order;
    if (this.data.actionLoading || this.data.state !== "success" || !order || order.economicDomain !== "V3" || !["SHIPPED", "RECEIVED"].includes(order.status)) return;
    this.setData({ actionLoading: true });
    wx.showModal({
      title: "处理收货及待办",
      content: "发货满七天的订单可处理收货；已收货订单可重试待办。模拟奖励不能提现。",
      success: (modal) => {
        if (!modal.confirm) { this.setData({ actionLoading: false }); return; }
        withTimeout(adminService.processV3DueReceipt(this.orderId), 20000).then((result) => {
          const message = result.receipt && result.receipt.reason === "NOT_DUE" ? "尚未达到七天收货期限"
            : result.economicProcessingComplete === true ? "待办已处理，模拟奖励不可提现" : "部分待办尚未完成，请核对状态";
          wx.showModal({ title: "处理结果", content: message, showCancel: false });
          return this.loadOrder();
        }).catch((error) => {
          const uncertain = !error || !error.adminBusinessError || error.code === "INTERNAL_ERROR";
          wx.showModal({ title: uncertain ? "处理结果待确认" : "未完成处理", content: uncertain ? "请刷新订单并核对收货及待办状态。" : getErrorMessage(error), showCancel: false });
          return this.loadOrder();
        }).finally(() => this.setData({ actionLoading: false }));
      },
      fail: () => this.setData({ actionLoading: false })
    });
  },
  bindCompany(event) {
    this.setData({ company: event.detail.value });
  },
  bindTrackingNo(event) {
    this.setData({ trackingNo: event.detail.value });
  },
  bindRejectReason(event) {
    this.setData({ rejectReason: event.detail.value });
  },
  showRejectForm() {
    if (!this.data.actionLoading) this.setData({ showRejectForm: true });
  },
  reviewPayment(event) {
    if (this.data.actionLoading || this.data.state !== "success") return;
    const order = this.data.order;
    const version = this.data.paymentReviewVersion;
    if (!order || order.economicDomain !== "V3" || order.status !== "PAYMENT_REVIEW" || !version) {
      wx.showToast({ title: "请刷新订单后核对", icon: "none" });
      return;
    }
    const reject = event.currentTarget.dataset.action === "reject";
    const reason = String(this.data.rejectReason || "").trim();
    if (reject && !reason) {
      wx.showToast({ title: "请填写退回原因", icon: "none" });
      return;
    }
    this.setData({ actionLoading: true });
    wx.showModal({
      title: reject ? "退回付款申报" : "模拟确认到账",
      content: reject ? "确认将测试申报退回待付款？" : "当前为 TEST 测试环境，请勿真实付款。确认后会扣减测试库存。",
      success: (result) => {
        if (!result.confirm) { this.setData({ actionLoading: false }); return; }
        const request = reject
          ? adminService.rejectPaymentDeclaration(this.orderId, reason, version)
          : adminService.confirmPayment(this.orderId, version);
        withTimeout(request, 12000).then(() => {
          wx.showToast({ title: reject ? "已退回" : "已模拟到账", icon: "success" });
          return this.loadOrder();
        }).catch((error) => {
          if (!error || !error.adminBusinessError || error.code === "INTERNAL_ERROR") {
            wx.showModal({ title: "审核结果待确认", content: "正在刷新订单，请核对付款及库存状态后再操作。", showCancel: false });
          } else {
            wx.showModal({ title: "未完成审核", content: getErrorMessage(error), showCancel: false });
          }
          return this.loadOrder();
        }).finally(() => this.setData({ actionLoading: false }));
      },
      fail: () => this.setData({ actionLoading: false })
    });
  },
  submitShipping() {
    const company = (this.data.company || "").trim();
    const trackingNo = (this.data.trackingNo || "").trim();
    if (!company || !trackingNo) {
      wx.showToast({ title: "请填写物流公司和物流单号", icon: "none" });
      return;
    }
    if (this.data.actionLoading) {
      return;
    }
    this.setData({ actionLoading: true });
    return withTimeout(adminService.shipOrder({ orderId: this.orderId, company, trackingNo }), 12000).then(() => {
      wx.showToast({ title: "发货成功", icon: "success" });
      return this.loadOrder();
    }).catch((error) => {
      if (!error || !error.adminBusinessError || error.code === "INTERNAL_ERROR") {
        wx.showModal({ title: "发货结果待确认", content: "正在刷新订单，请核对物流信息和订单状态后再操作。", showCancel: false });
        return this.loadOrder();
      }
      wx.showToast({ title: getErrorMessage(error), icon: "none" });
    }).finally(() => {
      this.setData({ actionLoading: false });
    });
  }
});
