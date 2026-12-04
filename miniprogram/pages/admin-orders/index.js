const adminService = require("../../services/admin");
const { ORDER_STATUS } = require("../../config/order");
const { withTimeout } = require("../../utils/timeout");
const TASK_NAMES = { LIFETIME: "终身业绩", DIRECT_RECRUIT: "合格直属", DIRECT_SIMULATION: "模拟直属奖励", NATIONAL_SIMULATION: "模拟全国销售", MARKET_SIMULATION: "模拟市场" };

function getErrorMessage(error) {
  const messages = {
    ADMIN_FORBIDDEN: "当前账号无管理权限",
    INVALID_ORDER_STATUS: "订单状态已变化，请刷新",
    INTERNAL_ERROR: "加载失败，请稍后重试"
  };
  return messages[error && error.code] || error && error.message || "加载失败，请稍后重试";
}

Page({
  data: {
    tabs: [
      { value: "", label: "全部" },
      { value: ORDER_STATUS.PENDING_PAYMENT, label: "待付款" },
      { value: ORDER_STATUS.PAYMENT_REVIEW, label: "待审核" },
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
    moreError: "",
    page: 1,
    hasMore: false,
    tasksOpen: false, tasksLoading: false, tasksError: "", tasks: [], tasksPage: 1, tasksTotal: 0
  },
  onLoad() {
    this.loaded = false;
    this.loadOrders(true);
  },
  onShow() {
    if (this.loaded) {
      this.loadOrders(true);
    }
    if (this.data.tasksOpen) this.loadTasks(1);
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
  toggleTasks() {
    const open = !this.data.tasksOpen;
    this.setData({ tasksOpen: open });
    if (open) this.loadTasks(1);
    else this.tasksRequestId = (this.tasksRequestId || 0) + 1;
  },
  loadTasks(page) {
    const requestId = this.tasksRequestId = (this.tasksRequestId || 0) + 1;
    this.requestedTasksPage = page;
    this.setData({ tasksLoading: true, tasksError: "" });
    return withTimeout(adminService.listPendingV3Tasks({ page, pageSize: 10 }), 12000).then((result) => {
      if (requestId !== this.tasksRequestId) return;
      this.setData({ tasksLoading: false, tasksPage: page, tasksTotal: result.total || 0,
        tasks: (result.list || []).map((task) => Object.assign({}, task, { label: TASK_NAMES[task.kind] || "未知待办" })) });
    }).catch((error) => {
      if (requestId !== this.tasksRequestId) return;
      this.setData({ tasksLoading: false, tasksError: getErrorMessage(error) });
    });
  },
  retryTasks() { return this.loadTasks(this.requestedTasksPage || this.data.tasksPage); },
  previousTasks() { if (!this.data.tasksLoading && this.data.tasksPage > 1) this.loadTasks(this.data.tasksPage - 1); },
  nextTasks() { if (!this.data.tasksLoading && this.data.tasksPage * 10 < this.data.tasksTotal) this.loadTasks(this.data.tasksPage + 1); },
  openTaskOrder(event) {
    const orderId = event.currentTarget.dataset.id;
    if (orderId) wx.navigateTo({ url: "/pages/admin-order-detail/index?orderId=" + encodeURIComponent(orderId) });
  },
  bindKeyword(event) {
    this.setData({ keyword: event.detail.value });
  },
  searchOrders() {
    this.setData({ keyword: (this.data.keyword || "").trim() });
    this.loadOrders(true);
  },
  loadOrders(reset) {
    if (!reset && (this.data.loading || this.data.loadingMore)) {
      return Promise.resolve();
    }
    const requestId = (this.listRequestId || 0) + 1;
    this.listRequestId = requestId;
    const page = reset ? 1 : this.data.page + 1;
    this.setData(reset ? { loading: true, loadingMore: false, error: "", moreError: "" } : { loadingMore: true, moreError: "" });
    return withTimeout(adminService.getOrders({
      status: this.data.activeStatus,
      keyword: (this.data.keyword || "").trim(),
      page,
      pageSize: 10
    }), 12000).then((result) => {
      if (requestId !== this.listRequestId) return;
      this.loaded = true;
      this.setData({
        orders: reset ? result.list : this.data.orders.concat(result.list),
        page: result.page,
        hasMore: result.hasMore,
        loading: false,
        loadingMore: false
      });
    }).catch((error) => {
      if (requestId !== this.listRequestId) return;
      this.setData({
        loading: false,
        loadingMore: false,
        error: reset ? getErrorMessage(error) : "",
        moreError: reset ? "" : "加载更多失败，点击重试"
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
