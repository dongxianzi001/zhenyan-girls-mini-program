const orderService = require("../../services/order");
const { ORDER_STATUS } = require("../../config/order");
const { withTimeout } = require("../../utils/timeout");
const { resolveCurrentEnvironment } = require("../../config/environment");

const REFUND_TAB = "REFUND";
const REFUND_STATUSES = [ORDER_STATUS.REFUND_REVIEW, ORDER_STATUS.REFUND_PENDING, ORDER_STATUS.REFUNDING, ORDER_STATUS.REFUNDED];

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
    historyAvailable: false,
    historyOnly: false,
    orders: [],
    loading: false,
    loadingMore: false,
    actionLoadingId: "",
    error: "",
    moreError: "",
    page: 1,
    hasMore: false
  },
  onLoad(options) {
    this.loaded = false;
    const environment = resolveCurrentEnvironment();
    const historyAvailable = environment.valid && environment.environmentName === "production";
    const historyOnly = historyAvailable && options?.history === "1";
    this.setData({ historyAvailable, historyOnly });
    if (historyOnly) wx.setNavigationBarTitle({ title: "历史订单" });
    const requestedStatus = String(options && options.status || "");
    const status = REFUND_STATUSES.includes(requestedStatus) ? REFUND_TAB : requestedStatus;
    if (this.data.tabs.some((item) => item.value === status)) this.setData({ activeStatus: status, activeTabId: "order-tab-" + (status || "all") });
    return this.loadOrders(true);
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
    if (!reset && (this.data.loading || this.data.loadingMore)) {
      return;
    }
    const revision = this.orderLoadRevision = (this.orderLoadRevision || 0) + 1;
    const status = this.data.activeStatus;
    const page = reset ? 1 : this.data.page + 1;
    this.setData(reset ? { loading: true, loadingMore: false, error: "", moreError: "" } : { loadingMore: true, moreError: "" });
    const history = this.data.historyOnly ? { historyOnly: true } : {};
    return withTimeout(orderService.getMyOrders({ status, page, pageSize: 10, ...history }), 12000).then((result) => {
      if (revision !== this.orderLoadRevision) return;
      if (this.data.historyOnly && result.historyOnly !== true) throw new Error("历史订单范围异常");
      this.listRefreshRequired = false;
      this.loaded = true;
      this.lastLoadedAt = Date.now();
      this.setData({
        orders: reset ? result.list : this.data.orders.concat(result.list),
        page: result.page,
        hasMore: result.hasMore,
        loading: false,
        loadingMore: false
      });
    }).catch((error) => {
      if (revision !== this.orderLoadRevision) return;
      this.listRefreshRequired = !!(error && error.code === "ORDER_LIST_REFRESH_REQUIRED");
      this.setData({
        loading: false,
        loadingMore: false,
        error: reset ? (error && error.code === "ORDER_LIST_REFRESH_REQUIRED" ? "订单状态正在更新" : "加载失败，请稍后重试") : "",
        moreError: reset ? "" : (error && error.code === "ORDER_LIST_REFRESH_REQUIRED" ? "订单状态正在更新，点击重试" : "加载更多失败，点击重试")
      });
    });
  },
  loadMore() {
    if (this.data.hasMore) {
      this.loadOrders(this.listRefreshRequired === true);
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
        withTimeout(orderService.cancelOrder(orderId), 12000).then(() => {
          wx.showToast({ title: "订单已取消", icon: "success" });
          this.loadOrders(true);
        }).catch((error) => {
          if (error && (error.orderStage === "CALL_FUNCTION_FAILED" || ["REQUEST_TIMEOUT", "INTERNAL_ERROR"].includes(error.code))) {
            wx.showModal({ title: "取消结果待确认", content: "请求可能仍在处理中，订单也可能已取消。请稍后重新进入订单页面核对状态。", showCancel: false });
          } else {
            wx.showToast({ title: error.message || "取消失败", icon: "none" });
          }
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
    const order = this.data.orders.find((item) => item._id === orderId);
    wx.showModal({
      title: "确认收货",
      content: order?.economicDomain === "V3"
        ? "确认已经收到商品吗？首次收货前，如有好友邀请码，可先到「我的 → 推荐关系」填写。"
        : "确认已经收到商品吗？",
      success: (result) => {
        if (!result.confirm) {
          return;
        }
        this.setData({ actionLoadingId: orderId });
        withTimeout(orderService.confirmReceipt(orderId), 12000).then((response) => {
          wx.showToast({
            title: response.rewardProcessingIncomplete ? "收货成功，奖励正在处理中" : "已确认收货",
            icon: response.rewardProcessingIncomplete ? "none" : "success"
          });
          this.loadOrders(true);
        }).catch((error) => {
          if (error && (error.orderStage === "CALL_FUNCTION_FAILED" || ["REQUEST_TIMEOUT", "INTERNAL_ERROR"].includes(error.code))) {
            wx.showModal({ title: "收货结果待确认", content: "请求可能仍在处理中，也可能已经收货。请稍后核对订单状态。", showCancel: false });
            this.loadOrders(true);
          } else {
            wx.showToast({ title: error.message || "操作失败", icon: "none" });
          }
        }).finally(() => {
          this.setData({ actionLoadingId: "" });
        });
      }
    });
  }
});
