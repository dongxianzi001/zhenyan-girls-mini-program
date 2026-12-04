const adminProductService = require("../../services/admin-product");

function getErrorMessage(error) {
  const messages = {
    ADMIN_FORBIDDEN: "当前账号无管理权限",
    INVALID_CATEGORY_NAME: "请输入分类名称",
    INVALID_CATEGORY_CODE: "分类编码仅支持英文、数字和短横线",
    CATEGORY_CODE_EXISTS: "分类编码已存在"
  };
  return messages[error.code] || error.message || "保存失败，请稍后重试";
}

Page({
  data: {
    categoryId: "",
    isEdit: false,
    loading: false,
    saving: false,
    form: { name: "", code: "", sort: "0", enabled: true }
  },
  onLoad(options) {
    const categoryId = options.categoryId || "";
    this.setData({ categoryId, isEdit: !!categoryId });
    if (categoryId) this.loadCategory();
  },
  loadCategory() {
    this.setData({ loading: true });
    adminProductService.getCategories({ page: 1, pageSize: 100 }).then((result) => {
      const category = (result.list || []).find((item) => item._id === this.data.categoryId);
      if (!category) throw { code: "CATEGORY_NOT_FOUND", message: "分类不存在" };
      this.setData({
        loading: false,
        form: { name: category.name, code: category.code, sort: String(category.sort || 0), enabled: category.enabled !== false }
      });
    }).catch((error) => {
      this.setData({ loading: false });
      wx.showToast({ title: getErrorMessage(error), icon: "none" });
    });
  },
  updateField(event) {
    this.setData({ ["form." + event.currentTarget.dataset.field]: event.detail.value });
  },
  toggleEnabled(event) {
    this.setData({ "form.enabled": event.detail.value });
  },
  saveCategory() {
    if (this.data.saving) return;
    const name = (this.data.form.name || "").trim();
    const code = (this.data.form.code || "").trim().toLowerCase();
    const sort = Number(this.data.form.sort || 0);
    if (!name) {
      wx.showToast({ title: "请输入分类名称", icon: "none" });
      return;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(code)) {
      wx.showToast({ title: "分类编码仅支持英文、数字和短横线", icon: "none" });
      return;
    }
    if (!Number.isInteger(sort)) {
      wx.showToast({ title: "请输入正确排序值", icon: "none" });
      return;
    }
    const category = { name, code, sort, enabled: this.data.form.enabled === true };
    this.setData({ saving: true });
    const request = this.data.isEdit
      ? adminProductService.updateCategory(this.data.categoryId, category)
      : adminProductService.createCategory(category);
    request.then(() => {
      wx.showToast({ title: this.data.isEdit ? "保存成功" : "分类已创建", icon: "success" });
      setTimeout(() => wx.navigateBack(), 500);
    }).catch((error) => {
      this.setData({ saving: false });
      wx.showToast({ title: getErrorMessage(error), icon: "none" });
    });
  }
});
