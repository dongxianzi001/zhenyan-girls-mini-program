const productService = require("../services/product");

Component({
  data: {
    selectedPath: "",
    storefrontMode: "PACKAGE_ONLY",
    cartCount: 0,
    tabs: [
      { pagePath: "/pages/home/index", text: "首页", symbol: "home" },
      { pagePath: "/pages/category/index", text: "商城", symbol: "goods" },
      { pagePath: "/pages/cart/index", text: "购物车", symbol: "cart", cart: true },
      { pagePath: "/pages/mine/index", text: "我的", symbol: "mine" }
    ]
  },
  lifetimes: {
    attached() {
      const pages = getCurrentPages();
      const current = pages[pages.length - 1];
      const selectedPath = current ? `/${current.route}` : "/pages/home/index";
      const cached = getApp().globalData && getApp().globalData.storefrontConfig || productService.DEFAULT_STOREFRONT_CONFIG;
      const app = getApp();
      this.setData({ selectedPath, storefrontMode: cached.storefrontMode, cartCount: Number(app.globalData && app.globalData.cartCount) || 0 });
      productService.getStorefrontConfig().then((config) => this.setData({ storefrontMode: config.storefrontMode })).catch(() => {});
    }
  },
  methods: {
    setSelected(pagePath) {
      if (pagePath) {
        this.setData({ selectedPath: pagePath });
      }
    },
    setCartCount(count) {
      this.setData({ cartCount: Number(count) || 0 });
    },
    switchTab(event) {
      const url = event.currentTarget.dataset.path;
      if (url && url !== this.data.selectedPath) {
        this.setData({ selectedPath: url });
        wx.switchTab({ url });
      }
    }
  }
});
