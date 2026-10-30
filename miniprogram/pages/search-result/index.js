const productService = require("../../services/product");

Page({
  data: {
    keyword: "",
    products: [],
    loading: false,
    error: ""
  },
  onLoad(options) {
    let keyword = "";
    try {
      keyword = decodeURIComponent(options.keyword || "").trim();
    } catch (error) {
      keyword = String(options.keyword || "").trim();
    }
    console.log("[search-result keyword]", keyword);
    this.setData({ keyword }, () => this.loadProducts());
  },
  loadProducts() {
    const keyword = (this.data.keyword || "").trim();
    if (!keyword) {
      this.setData({ products: [], loading: false, error: "" });
      return;
    }

    this.setData({ loading: true, error: "" });
    productService.searchProducts(keyword).then((result) => {
      console.log("[search-result products]", result);
      this.setData({
        products: result.list || [],
        loading: false
      });
    }).catch((error) => {
      console.error("[search-result error]", error);
      this.setData({
        products: [],
        loading: false,
        error: "加载失败，请稍后重试"
      });
    });
  },
  retry() {
    this.loadProducts();
  },
  openProduct(event) {
    const productId = event.currentTarget.dataset.id;
    wx.navigateTo({
      url: "/pages/product-detail/index?productId=" + productId
    });
  }
});
