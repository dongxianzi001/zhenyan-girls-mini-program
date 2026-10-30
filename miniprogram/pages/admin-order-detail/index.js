const adminService = require("../../services/admin");

function getErrorMessage(error) {
  const messages = {
    ADMIN_FORBIDDEN: "当前账号无管理权限",
    ORDER_NOT_FOUND: "订单不存在",
    INVALID_ORDER_STATUS: "订单状态已变化，请刷新",
    INVALID_SHIPPING_INFO: "请填写物流公司和物流单号",
    INTERNAL_ERROR: "操作失败，请稍后重试"
  };
  return messages[error.code] || error.message || "操作失败，请稍后重试";
}

Page({
  data: {
    state: "loading",
    message: "",
    order: null,
    actionLoading: false,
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
    adminService.getOrderDetail(this.orderId).then((result) => {
      this.setData({
        state: "success",
        order: result.order,
        showShippingForm: false
      });
    }).catch((error) => {
      this.setData({ state: "error", message: getErrorMessage(error) });
    });
  },
  showShippingForm() {
    this.setData({ showShippingForm: true });
  },
  bindCompany(event) {
    this.setData({ company: event.detail.value });
  },
  bindTrackingNo(event) {
    this.setData({ trackingNo: event.detail.value });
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
    adminService.shipOrder({ orderId: this.orderId, company, trackingNo }).then(() => {
      wx.showToast({ title: "发货成功", icon: "success" });
      this.loadOrder();
    }).catch((error) => {
      wx.showToast({ title: getErrorMessage(error), icon: "none" });
    }).finally(() => {
      this.setData({ actionLoading: false });
    });
  }
});
