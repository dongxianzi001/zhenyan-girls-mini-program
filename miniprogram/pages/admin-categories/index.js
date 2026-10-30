const adminProductService = require("../../services/admin-product");

function getErrorMessage(error) {
  const messages = {
    ADMIN_FORBIDDEN: "当前账号无管理权限",
    INTERNAL_ERROR: "加载失败，请稍后重试"
  };
  return messages[error.code] || error.message || "加载失败，请稍后重试";
}

Page({
  data: {
    categories: [],
    loading: false,
    error: ""
  },
  onLoad() {
    this.loaded = false;
    this.loadCategories();
  },
  onShow() {
    if (this.loaded) this.loadCategories();
  },
  onPullDownRefresh() {
    this.loadCategories().finally(() => wx.stopPullDownRefresh());
  },
  loadCategories() {
    if (this.data.loading) return Promise.resolve();
    this.setData({ loading: true, error: "" });
    return adminProductService.getCategories({ page: 1, pageSize: 100 }).then((result) => {
      this.loaded = true;
      this.setData({ categories: result.list || [], loading: false });
    }).catch((error) => {
      this.setData({ loading: false, error: getErrorMessage(error) });
    });
  },
  createCategory() {
    wx.navigateTo({ url: "/pages/admin-category-edit/index" });
  },
  editCategory(event) {
    wx.navigateTo({ url: "/pages/admin-category-edit/index?categoryId=" + event.currentTarget.dataset.id });
  },
  toggleEnabled(event) {
    const category = this.data.categories.find((item) => item._id === event.currentTarget.dataset.id);
    if (!category) return;
    const enabled = !category.enabled;
    wx.showModal({
      title: enabled ? "启用分类" : "停用分类",
      content: enabled ? "确定启用该分类吗？" : "停用后普通商城不再显示该分类，分类下商品不会被删除。确定继续吗？",
      success: (modal) => {
        if (!modal.confirm) return;
        adminProductService.setCategoryEnabled(category._id, enabled).then(() => {
          wx.showToast({ title: enabled ? "已启用" : "已停用", icon: "success" });
          this.loadCategories();
        }).catch((error) => wx.showToast({ title: getErrorMessage(error), icon: "none" }));
      }
    });
  }
});
