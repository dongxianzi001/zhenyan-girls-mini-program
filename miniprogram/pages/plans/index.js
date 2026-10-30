const productService = require("../../services/product");

const REFRESH_INTERVAL = 30000;

function sortPlans(plans) {
  return (plans || []).slice().sort((left, right) => {
    return Number(right.sort || 0) - Number(left.sort || 0) || Number(right.salesCount || 0) - Number(left.salesCount || 0);
  });
}

Page({
  data: {
    plans: [],
    initialLoading: true,
    errorMessage: ""
  },
  onLoad() {
    this.loadPlans();
  },
  onShow() {
    this.syncTabBar();
    if (!this.loadedAt || Date.now() - this.loadedAt >= REFRESH_INTERVAL) this.loadPlans({ silent: true });
  },
  syncTabBar() {
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar) tabBar.setSelected("/pages/plans/index");
  },
  loadPlans(options) {
    if (this.loadPromise) return this.loadPromise;
    const silent = options && options.silent === true && this.data.plans.length > 0;
    if (!silent) this.setData({ initialLoading: true, errorMessage: "" });
    this.loadPromise = productService.getProducts({ productType: "PACKAGE", page: 1, pageSize: 50, sortBy: "comprehensive" }).then((result) => {
      this.loadedAt = Date.now();
      this.setData({ plans: sortPlans(result.list), initialLoading: false, errorMessage: "" });
    }).catch((error) => {
      this.setData({ initialLoading: false, errorMessage: error.message || "方案加载失败" });
    }).finally(() => {
      this.loadPromise = null;
    });
    return this.loadPromise;
  },
  openProduct(event) {
    wx.navigateTo({ url: "/pages/product-detail/index?id=" + event.currentTarget.dataset.id });
  },
  openStore() {
    wx.switchTab({ url: "/pages/category/index" });
  }
});
