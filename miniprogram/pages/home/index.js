const productService = require("../../services/product");
const homeConfigService = require("../../services/home-config");

const REFRESH_INTERVAL = 30000;

function sortByStorePriority(products) {
  return (products || []).slice().sort((left, right) => Number(right.sort || 0) - Number(left.sort || 0) || Number(right.salesCount || 0) - Number(left.salesCount || 0));
}

function selectFeaturedPackages(packages, featuredPackages) {
  const sortedPackages = sortByStorePriority(packages);
  const packageMap = new Map(sortedPackages.map((item) => [item._id, item]));
  const configured = (featuredPackages || []).slice().sort((left, right) => Number(left.sort || 0) - Number(right.sort || 0))
    .map((item) => packageMap.get(item.productId)).filter(Boolean);
  if (configured.length) return configured;
  const recommended = sortedPackages.filter((item) => item.recommended);
  return recommended.length ? recommended : sortedPackages;
}

function presentQuickEntries(entries) {
  const labels = { scheme: "商城", share: "新品推荐", team: "我的团队", orders: "我的订单" };
  return (entries || []).map((item) => Object.assign({}, item, { title: labels[item.type] || item.title }));
}

Page({
  data: {
    storefront: productService.DEFAULT_STOREFRONT_CONFIG,
    homeConfig: homeConfigService.DEFAULT_HOME_CONFIG,
    quickEntries: presentQuickEntries(homeConfigService.DEFAULT_HOME_CONFIG.quickEntries),
    plans: [],
    featuredProducts: [],
    initialLoading: true,
    errorMessage: ""
  },
  onLoad() {
    this.loadHomeData();
  },
  onShow() {
    this.syncTabBar();
    if (!this.loadedAt || Date.now() - this.loadedAt >= REFRESH_INTERVAL) this.loadHomeData({ silent: true });
  },
  syncTabBar() {
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar) tabBar.setSelected("/pages/home/index");
  },
  loadHomeData(options) {
    if (this.homeLoadPromise) return this.homeLoadPromise;
    const silent = options && options.silent === true && this.data.plans.length > 0;
    if (!silent) this.setData({ initialLoading: true, errorMessage: "" });
    const configRequest = productService.getStorefrontConfig({ refresh: true }).catch(() => productService.DEFAULT_STOREFRONT_CONFIG);
    const homeConfigRequest = homeConfigService.getHomeConfig({ refresh: true });
    const plansRequest = productService.getProducts({ productType: "PACKAGE", page: 1, pageSize: 50 });
    const featuredRequest = productService.getRecommendedProducts({ productType: "SINGLE", pageSize: 4 }).catch(() => ({ list: [] }));
    this.homeLoadPromise = Promise.all([configRequest, homeConfigRequest, plansRequest, featuredRequest]).then(([storefront, homeConfig, plans, featured]) => {
      if (getApp().globalData) getApp().globalData.storefrontConfig = storefront;
      const tabBar = this.getTabBar && this.getTabBar();
      if (tabBar) tabBar.setData({ storefrontMode: storefront.storefrontMode });
      this.loadedAt = Date.now();
      this.setData({
        storefront,
        homeConfig,
        quickEntries: presentQuickEntries(homeConfig.quickEntries),
        plans: selectFeaturedPackages(plans.list, homeConfig.featuredPackages),
        featuredProducts: sortByStorePriority(featured.list),
        initialLoading: false,
        errorMessage: ""
      });
    }).catch((error) => {
      this.setData({ initialLoading: false, errorMessage: error.message || "首页内容加载失败" });
    }).finally(() => {
      this.homeLoadPromise = null;
    });
    return this.homeLoadPromise;
  },
  openStore() {
    wx.switchTab({ url: "/pages/category/index" });
  },
  openPlans() {
    wx.navigateTo({ url: "/pages/plans/index" });
  },
  openReferral() {
    wx.navigateTo({ url: "/pages/referral/index" });
  },
  openTeam() {
    wx.navigateTo({ url: "/pages/team-members/index" });
  },
  openOrders() {
    wx.navigateTo({ url: "/pages/order-list/index" });
  },
  openQuickEntry(event) {
    const type = event.currentTarget.dataset.type;
    if (type === "scheme") return this.openStore();
    if (type === "share") return this.openNewProducts();
    if (type === "team") return this.openTeam();
    if (type === "orders") return this.openOrders();
  },
  openProduct(event) {
    wx.navigateTo({ url: "/pages/product-detail/index?id=" + event.currentTarget.dataset.id });
  },
  openNewProducts() {
    wx.setStorageSync("BEAUTY_SELECTED_CATEGORY_V1", "SINGLE");
    this.openStore();
  },
  openHeroLink() {
    this.openPlans();
  }
});
