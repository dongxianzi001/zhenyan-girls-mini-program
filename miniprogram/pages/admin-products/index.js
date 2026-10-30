const adminProductService = require("../../services/admin-product");

const STATUS_OPTIONS = [
  { value: "", label: "全部" },
  { value: "true", label: "已上架" },
  { value: "false", label: "已下架" }
];

function getErrorMessage(error) {
  const messages = {
    ADMIN_FORBIDDEN: "当前账号无管理权限",
    INTERNAL_ERROR: "加载失败，请稍后重试"
  };
  return messages[error.code] || error.message || "加载失败，请稍后重试";
}

function getCategoryPresentation(product, categoryMap) {
  const category = categoryMap[product.categoryId];
  if (category) {
    return { categoryName: category.name, categoryDisabled: category.enabled !== true };
  }
  if (String(product.productType || "").toUpperCase() === "PACKAGE") {
    return { categoryName: "套餐", categoryDisabled: false };
  }
  return {
    categoryName: product.categoryId ? "分类已移除" : "未设置分类",
    categoryDisabled: false
  };
}

Page({
  data: {
    statusOptions: STATUS_OPTIONS,
    activeStatus: "",
    keyword: "",
    products: [],
    categoryMap: {},
    loading: false,
    loadingMore: false,
    error: "",
    page: 1,
    hasMore: false
  },
  onLoad() {
    this.loaded = false;
    this.loadCategories().then(() => this.loadProducts(true)).catch((error) => {
      this.setData({ error: getErrorMessage(error) });
    });
  },
  onShow() {
    if (this.loaded) {
      this.loadCategories().then(() => this.loadProducts(true)).catch((error) => {
        this.setData({ error: getErrorMessage(error) });
      });
    }
  },
  onPullDownRefresh() {
    this.loadCategories().then(() => this.loadProducts(true)).catch((error) => {
      this.setData({ error: getErrorMessage(error) });
    }).finally(() => wx.stopPullDownRefresh());
  },
  loadCategories() {
    return adminProductService.getCategories({ page: 1, pageSize: 100 }).then((result) => {
      const categoryMap = {};
      (result.list || []).forEach((category) => { categoryMap[category._id] = category; });
      this.setData({ categoryMap });
    });
  },
  selectStatus(event) {
    const activeStatus = event.currentTarget.dataset.status;
    if (activeStatus === this.data.activeStatus) return;
    this.setData({ activeStatus });
    this.loadProducts(true);
  },
  bindKeyword(event) {
    this.setData({ keyword: event.detail.value });
  },
  searchProducts() {
    this.setData({ keyword: (this.data.keyword || "").trim() });
    this.loadProducts(true);
  },
  loadProducts(reset) {
    if (this.data.loading || this.data.loadingMore) return Promise.resolve();
    const page = reset ? 1 : this.data.page + 1;
    const enabled = this.data.activeStatus === "" ? undefined : this.data.activeStatus === "true";
    this.setData(reset ? { loading: true, error: "" } : { loadingMore: true });
    return adminProductService.getProducts({
      keyword: (this.data.keyword || "").trim(),
      enabled,
      page,
      pageSize: 20
    }).then((result) => {
      const products = result.list.map((product) => {
        return Object.assign({}, product, getCategoryPresentation(product, this.data.categoryMap));
      });
      this.loaded = true;
      this.setData({
        products: reset ? products : this.data.products.concat(products),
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
    if (this.data.hasMore) this.loadProducts(false);
  },
  createProduct() {
    wx.navigateTo({ url: "/pages/admin-product-edit/index" });
  },
  editProduct(event) {
    wx.navigateTo({ url: "/pages/admin-product-edit/index?productId=" + event.currentTarget.dataset.id });
  },
  toggleEnabled(event) {
    const product = this.data.products.find((item) => item._id === event.currentTarget.dataset.id);
    if (!product) return;
    const nextEnabled = !product.enabled;
    wx.showModal({
      title: nextEnabled ? "上架商品" : "下架商品",
      content: nextEnabled ? "确定上架该商品吗？" : "下架后普通用户将无法浏览和购买该商品，确定继续吗？",
      success: (modal) => {
        if (!modal.confirm) return;
        adminProductService.setProductEnabled(product._id, nextEnabled).then(() => {
          wx.showToast({ title: nextEnabled ? "已上架" : "已下架", icon: "success" });
          this.loadProducts(true);
        }).catch((error) => wx.showToast({ title: getErrorMessage(error), icon: "none" }));
      }
    });
  },
  deleteProduct(event) {
    const product = this.data.products.find((item) => item._id === event.currentTarget.dataset.id);
    if (!product) return;
    wx.showModal({
      title: "删除测试商品",
      content: "删除后无法恢复。历史订单中的商品快照不受影响，建议日常使用下架。确定删除“" + product.name + "”吗？",
      confirmColor: "#a35b63",
      success: (modal) => {
        if (!modal.confirm) return;
        adminProductService.deleteProduct(product._id).then(() => {
          wx.showToast({ title: "商品已删除", icon: "success" });
          this.loadProducts(true);
        }).catch((error) => wx.showToast({ title: getErrorMessage(error), icon: "none" }));
      }
    });
  }
});
