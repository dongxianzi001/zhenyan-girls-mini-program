const productService = require("../../services/product");
const checkoutService = require("../../services/checkout");
const { withTimeout } = require("../../utils/timeout");

const SELECTED_CATEGORY_KEY = "BEAUTY_SELECTED_CATEGORY_V1";
const REFRESH_INTERVAL = 30000;

function buildCategories(items) {
  return [{ _id: "ALL", name: "全部" }, { _id: "PACKAGE", name: "方案" }].concat(items || []);
}

Page({
  data: {
    storefrontMode: "PACKAGE_ONLY",
    categories: buildCategories([]),
    selectedId: "ALL",
    keyword: "",
    sortBy: "comprehensive",
    priceOrder: "asc",
    products: [],
    page: 1,
    hasMore: false,
    initialLoading: true,
    loadingMore: false,
    errorMessage: ""
  },
  onLoad() {
    this.refreshStore();
  },
  onShow() {
    this.syncTabBar();
    const requestedCategory = this.consumeSelectedCategory();
    if (requestedCategory) this.pendingCategoryId = requestedCategory;
    if (!this.loadedAt || Date.now() - this.loadedAt >= REFRESH_INTERVAL || requestedCategory) this.refreshStore();
  },
  syncTabBar() {
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar) tabBar.setSelected("/pages/category/index");
  },
  consumeSelectedCategory() {
    try {
      const id = String(wx.getStorageSync(SELECTED_CATEGORY_KEY) || "");
      if (id) wx.removeStorageSync(SELECTED_CATEGORY_KEY);
      return id;
    } catch (error) {
      return "";
    }
  },
  refreshStore() {
    if (this.refreshPromise) return this.refreshPromise;
    const preferred = this.pendingCategoryId || this.consumeSelectedCategory() || this.data.selectedId;
    this.pendingCategoryId = "";
    if (!this.data.products.length) this.setData({ initialLoading: true, errorMessage: "" });
    const configRequest = productService.getStorefrontConfig({ refresh: true }).catch(() => productService.DEFAULT_STOREFRONT_CONFIG);
    this.refreshPromise = configRequest.then(async (config) => {
      const categoryItems = config.storefrontMode === "MIXED"
        ? await withTimeout(productService.getCategories(), 12000).catch(() => []) : [];
      const categories = buildCategories(categoryItems);
      const desired = (this.pendingCategoryId || preferred) === "SINGLE" ? "PACKAGE" : (this.pendingCategoryId || preferred);
      this.pendingCategoryId = "";
      const selectedId = categories.some((item) => item._id === desired) ? desired : "ALL";
      if (getApp().globalData) getApp().globalData.storefrontConfig = config;
      const tabBar = this.getTabBar && this.getTabBar();
      if (tabBar) tabBar.setData({ storefrontMode: config.storefrontMode });
      this.setData({ storefrontMode: config.storefrontMode, categories, selectedId });
      return this.loadProducts(true);
    }).catch((error) => {
      this.setData({ initialLoading: false, errorMessage: error.message || "商城加载失败" });
    }).finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  },
  buildQuery(page) {
    const query = { page, pageSize: 20, keyword: this.data.keyword.trim(), sortBy: this.data.sortBy, priceOrder: this.data.priceOrder };
    if (this.data.selectedId === "PACKAGE" || this.data.selectedId === "SINGLE") query.productType = this.data.selectedId;
    else if (this.data.selectedId !== "ALL") query.categoryId = this.data.selectedId;
    return query;
  },
  loadProducts(reset) {
    if (!reset && this.productPromise) return this.productPromise;
    const revision = this.productRevision = (this.productRevision || 0) + 1;
    const page = reset ? 1 : this.data.page + 1;
    if (reset) this.setData({ initialLoading: true, loadingMore: false, errorMessage: "" });
    else this.setData({ loadingMore: true, errorMessage: "" });
    const request = withTimeout(productService.getProducts(this.buildQuery(page)), 12000).then((result) => {
      if (revision !== this.productRevision) return;
      this.loadedAt = Date.now();
      this.setData({ products: reset ? result.list : this.data.products.concat(result.list), page: result.page, hasMore: result.hasMore, initialLoading: false, loadingMore: false });
    }).catch((error) => {
      if (revision !== this.productRevision) return;
      this.setData(Object.assign({ initialLoading: false, loadingMore: false, errorMessage: error.message || "商品加载失败" }, reset ? { products: [], hasMore: false } : {}));
    }).finally(() => {
      if (this.productPromise === request) this.productPromise = null;
    });
    this.productPromise = request;
    return request;
  },
  onKeywordInput(event) {
    this.setData({ keyword: event.detail.value });
  },
  submitSearch() {
    this.loadProducts(true);
  },
  selectCategory(event) {
    const selectedId = event.currentTarget.dataset.id;
    if (this.refreshPromise) this.pendingCategoryId = selectedId;
    if (selectedId !== this.data.selectedId) this.setData({ selectedId }, () => this.loadProducts(true));
  },
  selectSort(event) {
    const sortBy = event.currentTarget.dataset.sort;
    if (sortBy === "price" && this.data.sortBy === "price") this.setData({ priceOrder: this.data.priceOrder === "asc" ? "desc" : "asc" }, () => this.loadProducts(true));
    else this.setData({ sortBy }, () => this.loadProducts(true));
  },
  openProduct(event) {
    wx.navigateTo({ url: "/pages/product-detail/index?id=" + event.currentTarget.dataset.id });
  },
  buyNow(event) {
    const productId = event.currentTarget.dataset.id;
    try {
      if (!checkoutService.saveCheckout("buyNow", [{ productId, quantity: 1 }])) throw new Error("结算商品信息无效");
      wx.navigateTo({ url: "/pages/order-confirm/index?mode=buyNow" });
    } catch (error) { wx.showToast({ title: error.message || "暂无法发起结算", icon: "none" }); }
  },
  loadMore() {
    if (this.data.hasMore && !this.data.loadingMore) this.loadProducts(false);
  }
});
