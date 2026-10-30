const productService = require("../../services/product");
const checkoutService = require("../../services/checkout");

const SELECTED_CATEGORY_KEY = "BEAUTY_SELECTED_CATEGORY_V1";
const REFRESH_INTERVAL = 30000;

function buildCategories(items) {
  return [{ _id: "ALL", name: "全部" }, { _id: "PACKAGE", name: "方案" }, { _id: "SINGLE", name: "产品" }].concat(items || []);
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
    const categoryRequest = productService.getCategories().catch(() => []);
    this.refreshPromise = Promise.all([configRequest, categoryRequest]).then(([config, categoryItems]) => {
      const categories = buildCategories(categoryItems);
      const selectedId = categories.some((item) => item._id === preferred) ? preferred : "ALL";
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
    if (this.productPromise) return this.productPromise;
    const page = reset ? 1 : this.data.page + 1;
    if (reset && !this.data.products.length) this.setData({ initialLoading: true, errorMessage: "" });
    else this.setData({ loadingMore: !reset, errorMessage: "" });
    this.productPromise = productService.getProducts(this.buildQuery(page)).then((result) => {
      this.loadedAt = Date.now();
      this.setData({ products: reset ? result.list : this.data.products.concat(result.list), page: result.page, hasMore: result.hasMore, initialLoading: false, loadingMore: false });
    }).catch((error) => {
      this.setData({ initialLoading: false, loadingMore: false, errorMessage: error.message || "商品加载失败" });
    }).finally(() => {
      this.productPromise = null;
    });
    return this.productPromise;
  },
  onKeywordInput(event) {
    this.setData({ keyword: event.detail.value });
  },
  submitSearch() {
    this.loadProducts(true);
  },
  selectCategory(event) {
    const selectedId = event.currentTarget.dataset.id;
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
    if (!checkoutService.saveCheckout("buyNow", [{ productId, quantity: 1 }])) return;
    wx.navigateTo({ url: "/pages/order-confirm/index?mode=buyNow" });
  },
  loadMore() {
    if (this.data.hasMore && !this.data.loadingMore) this.loadProducts(false);
  }
});
