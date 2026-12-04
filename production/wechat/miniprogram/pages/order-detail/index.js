const orderService = require("../../services/order");
const referralService = require("../../services/referral");
const { withTimeout } = require("../../utils/timeout");

Page({
  data: {
    state: "loading",
    message: "",
    order: null,
    showInviteBeforeReceipt: false,
    actionLoading: false,
    packageExpanded: false
  },
  onLoad(options) {
    this.orderId = String(options.orderId || options.id || "").trim();
    this.loadOrder();
  },
  onShow() {
    if (this.hasShown) this.loadOrder();
    this.hasShown = true;
  },
  loadOrder() {
    if (!this.orderId) {
      this.setData({ state: "error", message: "订单参数无效" });
      return;
    }
    const revision = this.orderLoadRevision = (this.orderLoadRevision || 0) + 1;
    this.setData({ state: "loading", message: "", showInviteBeforeReceipt: false });
    return withTimeout(orderService.getOrderDetail(this.orderId), 12000).then((result) => {
      if (revision !== this.orderLoadRevision) return;
      const order = result.order;
      this.setData({ state: "success", order });
      if (order?.economicDomain === "V3" && order.canConfirmReceipt) {
        const lookup = Promise.resolve().then(() => referralService.getMyReferralInfo());
        withTimeout(lookup, 5000).then((info) => {
          if (revision === this.orderLoadRevision && info?.canAcceptInvite === true && !info.candidate) {
            this.setData({ showInviteBeforeReceipt: true });
          }
        }).catch(() => { /* Referral lookup must not delay order details or receipt. */ });
      }
    }).catch((error) => {
      if (revision !== this.orderLoadRevision) return;
      this.setData({ state: "error", message: error.message || "加载失败，请稍后重试" });
    });
  },
  payOrder() {
    wx.navigateTo({ url: "/pages/payment/index?orderId=" + this.orderId });
  },
  openInviteBeforeReceipt() {
    if (!this.data.actionLoading && this.data.showInviteBeforeReceipt) {
      wx.navigateTo({ url: "/pages/referral/index?mode=enter" });
    }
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
        withTimeout(orderService.cancelOrder(this.orderId), 12000).then((response) => {
          this.orderLoadRevision = (this.orderLoadRevision || 0) + 1;
          this.setData({ state: "success", order: response.order });
          getApp().globalData.orderListNeedsRefresh = true;
          wx.showToast({ title: "订单已取消", icon: "success" });
        }).catch((error) => {
          if (error && (error.orderStage === "CALL_FUNCTION_FAILED" || ["REQUEST_TIMEOUT", "INTERNAL_ERROR"].includes(error.code))) {
            getApp().globalData.orderListNeedsRefresh = true;
            wx.showModal({ title: "取消结果待确认", content: "请求可能仍在处理中，订单也可能已取消。请稍后重新进入订单页面核对状态。", showCancel: false });
          } else {
            wx.showToast({ title: error.message || "取消失败", icon: "none" });
          }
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
      content: this.data.showInviteBeforeReceipt
        ? "确认已经收到商品吗？如果你有好友邀请码，请先返回本页填写，再确认收货。"
        : "确认已经收到商品吗？",
      success: (result) => {
        if (!result.confirm) {
          return;
        }
        this.setData({ actionLoading: true });
        withTimeout(orderService.confirmReceipt(this.orderId), 12000).then((response) => {
          this.orderLoadRevision = (this.orderLoadRevision || 0) + 1;
          this.setData({ state: "success", order: response.order, showInviteBeforeReceipt: false });
          getApp().globalData.orderListNeedsRefresh = true;
          wx.showToast({
            title: response.rewardProcessingIncomplete ? "收货成功，奖励正在处理中" : "已确认收货",
            icon: response.rewardProcessingIncomplete ? "none" : "success"
          });
        }).catch((error) => {
          if (error && (error.orderStage === "CALL_FUNCTION_FAILED" || ["REQUEST_TIMEOUT", "INTERNAL_ERROR"].includes(error.code))) {
            getApp().globalData.orderListNeedsRefresh = true;
            wx.showModal({ title: "收货结果待确认", content: "请求可能仍在处理中，也可能已经收货。请稍后核对订单状态。", showCancel: false });
            this.loadOrder();
          } else {
            wx.showToast({ title: error.message || "操作失败", icon: "none" });
          }
        }).finally(() => {
          this.setData({ actionLoading: false });
        });
      }
    });
  }
});
