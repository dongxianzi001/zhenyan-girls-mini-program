const orderService = require("../../services/order");
const { ORDER_STATUS } = require("../../config/order");

const REFUND_TAB = "REFUND";
const REFUND_STATUSES = [ORDER_STATUS.REFUND_REVIEW, ORDER_STATUS.REFUND_PENDING, ORDER_STATUS.REFUNDED];

function loadOrderPage(status, page, pageSize) {
  if (status !== REFUND_TAB) return orderService.getMyOrders({ status, page, pageSize });
  return Promise.all(REFUND_STATUSES.map((refundStatus) => orderService.getMyOrders({ status: refundStatus, page, pageSize }))).then((results) => ({
    list: results.reduce((rows, result) => rows.concat(result.list || []), []).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)),
    page,
    hasMore: results.some((result) => result.hasMore)
  }));
}

Page({
  data: {
    tabs: [
      { value: "", label: "全部" },
      { value: ORDER_STATUS.PENDING_PAYMENT, label: "待付款" },
      { value: ORDER_STATUS.PAYMENT_REVIEW, label: "付款审核中" },
      { value: ORDER_STATUS.PAID, label: "待发货" },
      { value: ORDER_STATUS.SHIPPED, label: "待收货" },
      { value: ORDER_STATUS.RECEIVED, label: "已完成" },
      { value: REFUND_TAB, label: "售后/退款" }
    ],
    activeStatus: "",
    activeTabId: "order-tab-all",
    orders: [],
    loading: false,
    loadingMore: false,
    actionLoadingId: "",
    error: "",
    page: 1,
    hasMore: false
  },
  onLoad(options) {
    this.loaded = false;
    const requestedStatus = String(options && options.status || "");
    const status = REFUND_STATUSES.includes(requestedStatus) ? REFUND_TAB : requestedStatus;
    if (this.data.tabs.some((item) => item.value === status)) this.setData({ activeStatus: status, activeTabId: "order-tab-" + (status || "all") });
    this.loadOrders(true);
  },
  onShow() {
    const app = getApp();
    if (app.globalData && app.globalData.orderListNeedsRefresh) {
      app.globalData.orderListNeedsRefresh = false;
      this.loadOrders(true);
    } else if (this.loaded && (!this.lastLoadedAt || Date.now() - this.lastLoadedAt > 30000)) {
      this.loadOrders(true);
    }
  },
  selectTab(event) {
    const status = event.currentTarget.dataset.status || "";
    if (status === this.data.activeStatus) {
      return;
    }
    this.setData({ activeStatus: status, activeTabId: "order-tab-" + (status || "all") });
    this.loadOrders(true);
  },
  loadOrders(reset) {
    if (this.data.loading || this.data.loadingMore) {
      return;
    }
    const page = reset ? 1 : this.data.page + 1;
    this.setData(reset ? { loading: true, error: "" } : { loadingMore: true });
    loadOrderPage(this.data.activeStatus, page, 10).then((result) => {
      this.loaded = true;
      this.lastLoadedAt = Date.now();
      this.setData({
        orders: reset ? result.list : this.data.orders.concat(result.list),
        page: result.page,
        hasMore: result.hasMore,
        loading: false,
        loadingMore: false
      });
    }).catch(() => {
      this.setData({
        loading: false,
        loadingMore: false,
        error: reset ? "加载失败，请稍后重试" : ""
      });
    });
  },
  loadMore() {
    if (this.data.hasMore) {
      this.loadOrders(false);
    }
  },
  openOrder(event) {
    wx.navigateTo({ url: "/pages/order-detail/index?orderId=" + event.currentTarget.dataset.id });
  },
  payOrder(event) {
    wx.navigateTo({ url: "/pages/payment/index?orderId=" + event.currentTarget.dataset.id });
  },
  cancelOrder(event) {
    const orderId = event.currentTarget.dataset.id;
    if (this.data.actionLoadingId) {
      return;
    }
    wx.showModal({
      title: "取消订单",
      content: "确定取消该订单吗？",
      success: (result) => {
        if (!result.confirm) {
          return;
        }
        this.setData({ actionLoadingId: orderId });
        orderService.cancelOrder(orderId).then(() => {
          wx.showToast({ title: "订单已取消", icon: "success" });
          this.loadOrders(true);
        }).catch((error) => {
          wx.showToast({ title: error.message || "取消失败", icon: "none" });
          this.loadOrders(true);
        }).finally(() => {
          this.setData({ actionLoadingId: "" });
        });
      }
    });
  },
  confirmReceipt(event) {
    const orderId = event.currentTarget.dataset.id;
    if (this.data.actionLoadingId) {
      return;
    }
    wx.showModal({
      title: "确认收货",
      content: "确认已经收到商品吗？",
      success: (result) => {
        if (!result.confirm) {
          return;
        }
        this.setData({ actionLoadingId: orderId });
        orderService.confirmReceipt(orderId).then((response) => {
          wx.showToast({
            title: response.rewardProcessingIncomplete ? "收货成功，奖励正在处理中" : "已确认收货",
            icon: response.rewardProcessingIncomplete ? "none" : "success"
          });
          this.loadOrders(true);
        }).catch((error) => {
          wx.showToast({ title: error.message || "操作失败", icon: "none" });
        }).finally(() => {
          this.setData({ actionLoadingId: "" });
        });
      }
    });
  }
});
