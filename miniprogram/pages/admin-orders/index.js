const adminService = require("../../services/admin");
const { ORDER_STATUS } = require("../../config/order");

function getErrorMessage(error) {
  const messages = {
    ADMIN_FORBIDDEN: "当前账号无管理权限",
    INVALID_ORDER_STATUS: "订单状态已变化，请刷新",
    INTERNAL_ERROR: "加载失败，请稍后重试"
  };
  return messages[error.code] || error.message || "加载失败，请稍后重试";
}

Page({
  data: {
    tabs: [
      { value: "", label: "全部" },
      { value: ORDER_STATUS.PENDING_PAYMENT, label: "待付款" },
      { value: ORDER_STATUS.PAID, label: "待发货" },
      { value: ORDER_STATUS.SHIPPED, label: "待收货" },
      { value: ORDER_STATUS.RECEIVED, label: "已完成" },
      { value: ORDER_STATUS.CLOSED, label: "已关闭" }
    ],
    activeStatus: "",
    keyword: "",
    orders: [],
    loading: false,
    loadingMore: false,
    error: "",
    page: 1,
    hasMore: false
  },
  onLoad() {
    this.loaded = false;
    this.loadOrders(true);
  },
  onShow() {
    if (this.loaded) {
      this.loadOrders(true);
    }
  },
  onPullDownRefresh() {
    this.loadOrders(true).finally(() => wx.stopPullDownRefresh());
  },
  selectTab(event) {
    const status = event.currentTarget.dataset.status || "";
    if (status === this.data.activeStatus) {
      return;
    }
    this.setData({ activeStatus: status });
    this.loadOrders(true);
  },
  bindKeyword(event) {
    this.setData({ keyword: event.detail.value });
  },
  searchOrders() {
    this.setData({ keyword: (this.data.keyword || "").trim() });
    this.loadOrders(true);
  },
  loadOrders(reset) {
    if (this.data.loading || this.data.loadingMore) {
      return Promise.resolve();
    }
    const page = reset ? 1 : this.data.page + 1;
    this.setData(reset ? { loading: true, error: "" } : { loadingMore: true });
    return adminService.getOrders({
      status: this.data.activeStatus,
      keyword: (this.data.keyword || "").trim(),
      page,
      pageSize: 10
    }).then((result) => {
      this.loaded = true;
      this.setData({
        orders: reset ? result.list : this.data.orders.concat(result.list),
        page: result.page,
        hasMore: result.hasMore,
        loading: false,
        loadingMore: false
      });
    }).catch((error) => {
      this.setData({
        loading: false,
        loadingMore: false,
        error: reset ? getErrorMessage(error) : ""
      });
    });
  },
  loadMore() {
    if (this.data.hasMore) {
      this.loadOrders(false);
    }
  },
  openOrder(event) {
    wx.navigateTo({ url: "/pages/admin-order-detail/index?orderId=" + event.currentTarget.dataset.id });
  }
});
