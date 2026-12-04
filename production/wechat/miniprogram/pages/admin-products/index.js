const adminProductService = require("../../services/admin-product");
const { withTimeout } = require("../../utils/timeout");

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
  return messages[error && error.code] || error && error.message || "加载失败，请稍后重试";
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
    moreError: "",
    togglingProductId: "",
    page: 1,
    hasMore: false
  },
  onLoad() {
    this.loaded = false;
    this.refreshProducts();
  },
  onShow() {
    if (this.loaded) {
      this.refreshProducts();
    }
  },
  onPullDownRefresh() {
    this.refreshProducts().finally(() => wx.stopPullDownRefresh());
  },
  refreshProducts() {
    this.setData({ loading: true, error: "" });
    return this.loadCategories().then(() => this.loadProducts(true)).catch((error) => {
      this.setData({ loading: false, error: getErrorMessage(error) });
    });
  },
  loadCategories() {
    return withTimeout(adminProductService.getCategories({ page: 1, pageSize: 100 }), 12000).then((result) => {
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
    if (!reset && (this.data.loading || this.data.loadingMore)) return Promise.resolve();
    const requestId = this.productRequestId = (this.productRequestId || 0) + 1;
    const page = reset ? 1 : this.data.page + 1;
    const enabled = this.data.activeStatus === "" ? undefined : this.data.activeStatus === "true";
    this.setData(reset ? { loading: true, loadingMore: false, error: "", moreError: "" } : { loadingMore: true, moreError: "" });
    return withTimeout(adminProductService.getProducts({
      keyword: (this.data.keyword || "").trim(),
      enabled,
      page,
      pageSize: 20
    }), 12000).then((result) => {
      if (requestId !== this.productRequestId) return;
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
      if (requestId !== this.productRequestId) return;
      this.setData({
        loading: false,
        loadingMore: false,
        error: reset ? getErrorMessage(error) : "",
        moreError: reset ? "" : "加载更多失败，点击重试"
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
    if (this.data.togglingProductId) return;
    const product = this.data.products.find((item) => item._id === event.currentTarget.dataset.id);
    if (!product) return;
    const nextEnabled = !product.enabled;
    this.setData({ togglingProductId: product._id });
    wx.showModal({
      title: nextEnabled ? "上架商品" : "下架商品",
      content: nextEnabled ? "确定上架该商品吗？" : "下架后普通用户将无法浏览和购买该商品，确定继续吗？",
      success: (modal) => {
        if (!modal.confirm) { this.setData({ togglingProductId: "" }); return; }
        const request = adminProductService.setProductEnabled(product._id, nextEnabled);
        withTimeout(request, 12000).catch((error) => {
          if (error && error.code === "REQUEST_TIMEOUT") {
            wx.showModal({ title: "操作仍在处理中", content: "请稍候，或稍后重新进入商品列表核对上架状态。", showCancel: false });
          }
        });
        request.then(() => {
          wx.showToast({ title: nextEnabled ? "已上架" : "已下架", icon: "success" });
        }).catch((error) => {
          if (!error || !error.adminBusinessError || error.code === "INTERNAL_ERROR") {
            wx.showModal({ title: "操作结果待确认", content: "请核对商品当前上架状态后再操作。", showCancel: false });
          } else {
            wx.showToast({ title: getErrorMessage(error), icon: "none" });
          }
        }).finally(() => {
          this.setData({ togglingProductId: "" });
          this.loadProducts(true);
        });
      },
      fail: () => this.setData({ togglingProductId: "" })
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
