const orderService = require("../../services/order");

Page({
  data: { state: "loading", message: "", order: null, reason: "", contact: "", submitting: false },
  onLoad(options) {
    this.orderId = String(options.orderId || "").trim();
    this.loadOrder();
  },
  loadOrder() {
    if (!this.orderId) return this.setData({ state: "error", message: "订单参数无效" });
    this.setData({ state: "loading", message: "" });
    orderService.getOrderDetail(this.orderId).then((result) => {
      if (!result.order.canRequestRefund) throw new Error("当前订单不能申请退款");
      this.setData({ state: "success", order: result.order });
    }).catch((error) => this.setData({ state: "error", message: error.message || "订单加载失败" }));
  },
  inputReason(event) { this.setData({ reason: event.detail.value }); },
  inputContact(event) { this.setData({ contact: event.detail.value }); },
  submit() {
    const reason = this.data.reason.trim();
    if (!reason) return wx.showToast({ title: "请填写退款原因", icon: "none" });
    if (this.data.submitting) return;
    this.setData({ submitting: true });
    orderService.requestRefund({ orderId: this.orderId, reason, contact: this.data.contact.trim() }).then(() => {
      getApp().globalData.orderListNeedsRefresh = true;
      wx.showToast({ title: "退款申请已提交", icon: "success" });
      setTimeout(() => wx.redirectTo({ url: "/pages/order-detail/index?orderId=" + this.orderId }), 500);
    }).catch((error) => wx.showToast({ title: error.message || "退款申请提交失败", icon: "none" })).finally(() => this.setData({ submitting: false }));
  }
});
