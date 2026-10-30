const adminProductService = require("../../services/admin-product");
const { yuanToFen } = require("../../utils/money");
const cloud = require("../../utils/cloud");

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_IMAGES = 9;

function getErrorMessage(error) {
  const messages = {
    ADMIN_FORBIDDEN: "当前账号无管理权限",
    INVALID_PRICEFEN: "请输入正确售价",
    INVALID_ORIGINALPRICEFEN: "请输入正确划线原价",
    INVALID_STOCK: "请输入正确库存",
    INVALID_CATEGORY_ID: "请选择商品分类",
    CATEGORY_NOT_FOUND: "商品分类不存在",
    INVALID_PRODUCT_NAME: "请输入商品名称"
  };
  return messages[error.code] || error.message || "保存失败，请稍后重试";
}

function getFileInfo(filePath) {
  return new Promise((resolve, reject) => wx.getFileInfo({ filePath, success: resolve, fail: reject }));
}

function getFileExtension(filePath) {
  const match = String(filePath || "").match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/);
  return match ? match[1].toLowerCase() : "";
}

Page({
  data: {
    productId: "",
    isEdit: false,
    categories: [],
    categoryIndex: -1,
    form: {
      name: "",
      subtitle: "",
      categoryId: "",
      priceYuan: "",
      originalPriceYuan: "",
      stock: "0",
      coverImage: "",
      images: [],
      tagsText: "",
      description: "",
      recommended: false,
      enabled: true,
      sort: "0",
      productType: "SINGLE"
    },
    loading: true,
    saving: false
  },
  onLoad(options) {
    const productId = options.productId || "";
    this.setData({ productId, isEdit: !!productId });
    this.loadData();
  },
  loadData() {
    this.setData({ loading: true });
    const categoriesPromise = adminProductService.getCategories({ page: 1, pageSize: 100 });
    const productPromise = this.data.productId ? adminProductService.getProduct(this.data.productId) : Promise.resolve(null);
    return Promise.all([categoriesPromise, productPromise]).then(([categoriesResult, product]) => {
      const categories = categoriesResult.list || [];
      const form = product ? {
        name: product.name || "",
        subtitle: product.subtitle || "",
        categoryId: product.categoryId || "",
        priceYuan: product.priceYuan,
        originalPriceYuan: product.originalPriceFen ? product.originalPriceYuan : "",
        stock: String(product.stock),
        coverImage: product.coverImage || "",
        images: product.images || [],
        tagsText: (product.tags || []).join("，"),
        description: product.description || "",
        recommended: product.recommended === true,
        enabled: product.enabled !== false,
        sort: String(product.sort || 0),
        productType: String(product.productType || "").toUpperCase() === "PACKAGE" ? "PACKAGE" : "SINGLE"
      } : this.data.form;
      this.setData({
        categories,
        categoryIndex: categories.findIndex((category) => category._id === form.categoryId),
        form,
        loading: false
      });
    }).catch((error) => {
      this.setData({ loading: false });
      wx.showToast({ title: getErrorMessage(error), icon: "none" });
    });
  },
  updateField(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ ["form." + field]: event.detail.value });
  },
  selectCategory(event) {
    const categoryIndex = Number(event.detail.value);
    const category = this.data.categories[categoryIndex];
    if (category) this.setData({ categoryIndex, "form.categoryId": category._id });
  },
  toggleField(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ ["form." + field]: event.detail.value });
  },
  selectProductType(event) {
    if (!this.productId) this.setData({ "form.productType": "SINGLE" });
  },
  chooseCoverImage() {
    this.chooseAndUploadImage().then((fileID) => {
      if (fileID) this.setData({ "form.coverImage": fileID });
    }).catch((error) => wx.showToast({ title: error.message || "图片上传失败", icon: "none" }));
  },
  chooseDetailImages() {
    const remaining = MAX_IMAGES - this.data.form.images.length;
    if (remaining <= 0) {
      wx.showToast({ title: "商品图片最多9张", icon: "none" });
      return;
    }
    this.chooseAndUploadImage(Math.min(remaining, 3), true).then((fileIDs) => {
      if (fileIDs && fileIDs.length) this.setData({ "form.images": this.data.form.images.concat(fileIDs) });
    }).catch((error) => wx.showToast({ title: error.message || "图片上传失败", icon: "none" }));
  },
  chooseAndUploadImage(count, multiple) {
    return new Promise((resolve, reject) => {
      wx.chooseImage({
        count: count || 1,
        sizeType: ["compressed"],
        sourceType: ["album", "camera"],
        success: (result) => {
          const paths = result.tempFilePaths || [];
          Promise.all(paths.map((path) => this.uploadImage(path))).then((fileIDs) => {
            resolve(multiple ? fileIDs : fileIDs[0]);
          }).catch(reject);
        },
        fail: () => reject(new Error("未选择图片"))
      });
    });
  },
  uploadImage(filePath) {
    const extension = getFileExtension(filePath);
    if (["jpg", "jpeg", "png", "webp"].indexOf(extension) < 0) {
      return Promise.reject(new Error("仅支持 JPG、PNG 或 WEBP 图片"));
    }
    return getFileInfo(filePath).then((fileInfo) => {
      if (fileInfo.size > MAX_IMAGE_SIZE) throw new Error("图片不能超过 5MB");
      const cloudPath = "products/" + Date.now() + "_" + Math.random().toString(36).slice(2, 10) + "." + extension;
      return cloud.uploadFile({ cloudPath, filePath }).then((result) => result.fileID);
    });
  },
  removeCoverImage() {
    this.setData({ "form.coverImage": "" });
  },
  removeDetailImage(event) {
    const index = Number(event.currentTarget.dataset.index);
    const images = this.data.form.images.slice();
    images.splice(index, 1);
    this.setData({ "form.images": images });
  },
  getProductPayload() {
    const form = this.data.form;
    const priceFen = yuanToFen(form.priceYuan);
    const originalPriceFen = form.originalPriceYuan ? yuanToFen(form.originalPriceYuan) : 0;
    const stock = Number(form.stock);
    const sort = Number(form.sort || 0);
    if (priceFen === null) throw new Error("请输入正确售价");
    if (originalPriceFen === null) throw new Error("请输入正确划线原价");
    if (!Number.isInteger(stock) || stock < 0) throw new Error("请输入正确库存");
    if (!Number.isInteger(sort)) throw new Error("请输入正确排序值");
    return {
      name: (form.name || "").trim(),
      subtitle: (form.subtitle || "").trim(),
      categoryId: form.categoryId,
      priceFen,
      originalPriceFen,
      stock,
      coverImage: form.coverImage,
      images: form.images,
      tags: (form.tagsText || "").split(/[，,]/).map((tag) => tag.trim()).filter(Boolean),
      description: (form.description || "").trim(),
      recommended: form.recommended === true,
      enabled: form.enabled === true,
      sort,
      productType: form.productType
    };
  },
  saveProduct() {
    if (this.data.saving) return;
    let product;
    try {
      product = this.getProductPayload();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
      return;
    }
    this.setData({ saving: true });
    const request = this.data.isEdit
      ? adminProductService.updateProduct(this.data.productId, product)
      : adminProductService.createProduct(product);
    request.then(() => {
      wx.showToast({ title: this.data.isEdit ? "保存成功" : "商品已创建", icon: "success" });
      setTimeout(() => wx.navigateBack(), 500);
    }).catch((error) => {
      this.setData({ saving: false });
      wx.showToast({ title: getErrorMessage(error), icon: "none" });
    });
  }
});
