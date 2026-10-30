const orderService = require("../../services/order");

Page({
  data: {
    state: "loading",
    message: "",
    order: null,
    actionLoading: false,
    packageExpanded: false
  },
  onLoad(options) {
    this.orderId = String(options.orderId || options.id || "").trim();
    this.loadOrder();
  },
  loadOrder() {
    if (!this.orderId) {
      this.setData({ state: "error", message: "订单参数无效" });
      return;
    }
    this.setData({ state: "loading", message: "" });
    orderService.getOrderDetail(this.orderId).then((result) => {
      this.setData({ state: "success", order: result.order });
    }).catch((error) => {
      this.setData({ state: "error", message: error.message || "加载失败，请稍后重试" });
    });
  },
  payOrder() {
    wx.navigateTo({ url: "/pages/payment/index?orderId=" + this.orderId });
  },
  requestRefund() {
    wx.navigateTo({ url: "/pages/refund-apply/index?orderId=" + this.orderId });
  },
  togglePackage() { this.setData({ packageExpanded: !this.data.packageExpanded }); },
  cancelOrder() {
    if (this.data.actionLoading) {
      return;
    }
    wx.showModal({
      title: "取消订单",
      content: "确定取消该订单吗？",
      success: (result) => {
        if (!result.confirm) {
          return;
        }
        this.setData({ actionLoading: true });
        orderService.cancelOrder(this.orderId).then((response) => {
          this.setData({ order: response.order });
          getApp().globalData.orderListNeedsRefresh = true;
          wx.showToast({ title: "订单已取消", icon: "success" });
        }).catch((error) => {
          wx.showToast({ title: error.message || "取消失败", icon: "none" });
          this.loadOrder();
        }).finally(() => {
          this.setData({ actionLoading: false });
        });
      }
    });
  },
  confirmReceipt() {
    if (this.data.actionLoading) {
      return;
    }
    wx.showModal({
      title: "确认收货",
      content: "确认已经收到商品吗？",
      success: (result) => {
        if (!result.confirm) {
          return;
        }
        this.setData({ actionLoading: true });
        orderService.confirmReceipt(this.orderId).then((response) => {
          this.setData({ order: response.order });
          getApp().globalData.orderListNeedsRefresh = true;
          wx.showToast({
            title: response.rewardProcessingIncomplete ? "收货成功，奖励正在处理中" : "已确认收货",
            icon: response.rewardProcessingIncomplete ? "none" : "success"
          });
        }).catch((error) => {
          wx.showToast({ title: error.message || "操作失败", icon: "none" });
        }).finally(() => {
          this.setData({ actionLoading: false });
        });
      }
    });
  }
});
