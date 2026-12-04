const adminProductService = require("../../services/admin-product");
const { yuanToFen } = require("../../utils/money");
const cloud = require("../../utils/cloud");
const { withTimeout } = require("../../utils/timeout");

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
    ,PRODUCT_STOCK_CHANGED: "库存已变化，请重新打开商品后核对"
    ,PRODUCT_PACKAGE_CHANGED: "套餐组成已变化，请重新打开商品后核对"
    ,PACKAGE_CODE_EXISTS: "套餐编码已存在，请核对商品列表"
  };
  return messages[error && error.code] || error && error.message || "操作失败，请稍后重试";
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
    editable: false,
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
      productType: "PACKAGE",
      packageCode: "",
      packageItems: [{ name: "", quantity: "1" }],
      directEligible: false,
      teamPerformanceEligible: false,
      agentUpgradeEligible: false,
      directRecruitEligible: false,
      eligibilityConfirmed: false
    },
    loading: true,
    loadError: "",
    uploadingImages: false,
    saving: false,
    saveUncertain: false
  },
  onLoad(options) {
    const productId = options.productId || "";
    this.setData({ productId, isEdit: !!productId });
    this.loadData();
  },
  loadData() {
    if (this.data.loading && this.loadStarted) return Promise.resolve();
    this.loadStarted = true;
    this.setData({ loading: true, loadError: "" });
    const categoriesPromise = adminProductService.getCategories({ page: 1, pageSize: 100 });
    const productPromise = this.data.productId ? adminProductService.getProduct(this.data.productId) : Promise.resolve(null);
    return withTimeout(Promise.all([categoriesPromise, productPromise]), 12000).then(([categoriesResult, product]) => {
      const categories = categoriesResult.list || [];
      this.loadedStock = product && Number.isSafeInteger(product.stock) && product.stock >= 0 ? product.stock : null;
      const packageItems = product && Array.isArray(product.packageItems) && product.packageItems.length
        ? product.packageItems.map((item) => ({ name: String(item.name || ""), quantity: String(item.quantity) }))
        : [{ name: "", quantity: "1" }];
      this.loadedPackageItems = JSON.stringify(packageItems);
      const form = product ? {
        name: product.name || "",
        subtitle: product.subtitle || "",
        categoryId: product.categoryId || "",
        priceYuan: product.priceYuan,
        originalPriceYuan: product.originalPriceFen ? product.originalPriceYuan : "",
        stock: String(product.stock),
        coverImage: product.coverImage || "",
        images: Array.isArray(product.detailImages) ? product.detailImages : (Array.isArray(product.images) ? product.images : []),
        tagsText: (product.tags || []).join("，"),
        description: product.description || "",
        recommended: product.recommended === true,
        enabled: product.enabled !== false,
        sort: String(product.sort || 0),
        productType: String(product.productType || "").toUpperCase() === "PACKAGE" ? "PACKAGE" : "SINGLE",
        packageCode: product.packageCode || "",
        packageItems
      } : this.data.form;
      this.setData({
        categories,
        categoryIndex: categories.findIndex((category) => category._id === form.categoryId),
        form,
        editable: !this.data.isEdit || Boolean(product && product.economicDomain === "V3" && String(product.productType || "").toUpperCase() === "PACKAGE" && this.loadedStock !== null),
        loading: false
      });
    }).catch((error) => {
      this.setData({ loading: false, loadError: getErrorMessage(error) });
    }).finally(() => { this.loadStarted = false; });
  },
  updateField(event) {
    const field = event.currentTarget.dataset.field;
    const patch = { ["form." + field]: event.detail.value };
    if (field === "packageCode") patch["form.eligibilityConfirmed"] = false;
    this.setData(patch);
  },
  selectCategory(event) {
    const categoryIndex = Number(event.detail.value);
    const category = this.data.categories[categoryIndex];
    if (category) this.setData({ categoryIndex, "form.categoryId": category._id });
  },
  toggleField(event) {
    const field = event.currentTarget.dataset.field;
    const patch = { ["form." + field]: event.detail.value };
    if (["directEligible", "teamPerformanceEligible", "agentUpgradeEligible", "directRecruitEligible"].includes(field)) patch["form.eligibilityConfirmed"] = false;
    this.setData(patch);
  },
  updatePackageItem(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = event.currentTarget.dataset.field;
    if (!Number.isInteger(index) || !["name", "quantity"].includes(field)) return;
    this.setData({ ["form.packageItems[" + index + "]." + field]: event.detail.value });
  },
  addPackageItem() {
    if (this.data.form.packageItems.length >= 50) return;
    this.setData({ "form.packageItems": this.data.form.packageItems.concat([{ name: "", quantity: "1" }]) });
  },
  removePackageItem(event) {
    const index = Number(event.currentTarget.dataset.index);
    if (!Number.isInteger(index) || this.data.form.packageItems.length <= 1) return;
    this.setData({ "form.packageItems": this.data.form.packageItems.filter((_, i) => i !== index) });
  },
  selectProductType(event) {
    if (!this.productId) this.setData({ "form.productType": "SINGLE" });
  },
  chooseCoverImage() {
    if (this.data.uploadingImages || this.data.saving || this.data.saveUncertain) return;
    this.setData({ uploadingImages: true });
    return this.chooseAndUploadImage().then((fileID) => {
      if (fileID) this.setData({ "form.coverImage": fileID });
    }).catch((error) => wx.showToast({ title: error.message || "图片上传失败", icon: "none" }))
      .finally(() => this.setData({ uploadingImages: false }));
  },
  chooseDetailImages() {
    if (this.data.uploadingImages || this.data.saving || this.data.saveUncertain) return;
    const remaining = MAX_IMAGES - this.data.form.images.length;
    if (remaining <= 0) {
      wx.showToast({ title: "商品图片最多9张", icon: "none" });
      return;
    }
    this.setData({ uploadingImages: true });
    return this.chooseAndUploadImage(Math.min(remaining, 3), true).then((fileIDs) => {
      if (fileIDs && fileIDs.length) this.setData({ "form.images": this.data.form.images.concat(fileIDs) });
    }).catch((error) => wx.showToast({ title: error.message || "图片上传失败", icon: "none" }))
      .finally(() => this.setData({ uploadingImages: false }));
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
    if (this.data.uploadingImages || this.data.saving || this.data.saveUncertain) return;
    this.setData({ "form.coverImage": "" });
  },
  removeDetailImage(event) {
    if (this.data.uploadingImages || this.data.saving || this.data.saveUncertain) return;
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
    if (!String(form.name || "").trim()) throw new Error("请输入商品名称");
    if (!Number.isSafeInteger(priceFen) || priceFen < 0 || (form.enabled && priceFen === 0)) throw new Error("请输入正确售价，上架套餐售价须大于零");
    if (!Number.isSafeInteger(originalPriceFen) || originalPriceFen < 0) throw new Error("请输入正确划线原价");
    if (!Number.isSafeInteger(stock) || stock < 0) throw new Error("请输入正确库存");
    if (!Number.isSafeInteger(sort)) throw new Error("请输入正确排序值");
    const product = {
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
    if (this.data.isEdit && JSON.stringify(form.packageItems) !== this.loadedPackageItems) {
      const items = form.packageItems.map((item) => ({ name: String(item.name || "").trim(), quantity: Number(item.quantity) }));
      if (!items.length || items.some((item) => !item.name || !Number.isSafeInteger(item.quantity) || item.quantity < 1)) throw new Error("请完整填写套餐组成");
      if (String(form.packageCode || "").trim().toUpperCase() === "MASK" && (items.length !== 1 || items[0].quantity !== 10)) throw new Error("面膜套餐每组须为10盒");
      product.packageItems = items;
    }
    if (!this.data.isEdit) {
      const code = String(form.packageCode || "").trim().toUpperCase();
      if (!/^[A-Z0-9_-]+$/.test(code)) throw new Error("请填写有效的套餐编码");
      const items = form.packageItems.map((item) => ({ name: String(item.name || "").trim(), quantity: Number(item.quantity) }));
      if (!items.length || items.some((item) => !item.name || !Number.isSafeInteger(item.quantity) || item.quantity < 1)) throw new Error("请完整填写套餐组成");
      const fixedPrices = { PRINCIPAL: 995000, PARTNER: 1990000, MASK: 45000 };
      if (Object.prototype.hasOwnProperty.call(fixedPrices, code)) {
        if (priceFen !== fixedPrices[code]) throw new Error("固定套餐价格不符合既定规则");
        if (code === "MASK" && (items.length !== 1 || items[0].quantity !== 10)) throw new Error("面膜套餐每组须为10盒");
        if (!form.directEligible || !form.teamPerformanceEligible || !form.agentUpgradeEligible
          || form.directRecruitEligible !== (code !== "MASK")) throw new Error("固定套餐资格不符合既定规则");
      }
      if (!form.eligibilityConfirmed) throw new Error("请核对并确认套餐资格");
      Object.assign(product, { saleMode: "plan", packageCode: code, packageItems: items,
        rewardConfig: { directEligible: form.directEligible === true, rewardBaseFen: form.directEligible ? priceFen : 0,
          cityEligible: false, provinceEligible: false, cityRegionRewardFen: 0, provinceRegionRewardFen: 0 },
        performanceConfig: { teamPerformanceEligible: form.teamPerformanceEligible === true,
          agentUpgradeEligible: form.agentUpgradeEligible === true, directRecruitEligible: form.directRecruitEligible === true } });
    }
    return product;
  },
  saveProduct() {
    if (this.data.loading || this.data.loadError || this.data.saving || this.data.saveUncertain) return;
    if (this.data.uploadingImages) return wx.showToast({ title: "图片处理中，请稍候", icon: "none" });
    if (!this.data.editable || (this.data.isEdit && (this.loadedStock === null || this.loadedStock === undefined))) {
      wx.showToast({ title: "请使用电脑后台维护", icon: "none" });
      return;
    }
    let product;
    try {
      product = this.getProductPayload();
    } catch (error) {
      wx.showModal({ title: "请检查套餐信息", content: error.message || "请检查填写内容", showCancel: false });
      return;
    }
    this.setData({ saving: true });
    const request = this.data.isEdit
      ? adminProductService.updateProduct(this.data.productId, product, this.loadedStock,
        product.packageItems ? JSON.parse(this.loadedPackageItems) : undefined)
      : adminProductService.createProduct(product);
    withTimeout(request, 12000).then(() => {
      wx.showToast({ title: this.data.isEdit ? "保存成功" : "商品已创建", icon: "success" });
      setTimeout(() => wx.navigateBack(), 500);
    }).catch((error) => {
      this.setData({ saving: false });
      if (!error || !error.adminBusinessError || error.code === "INTERNAL_ERROR") {
        this.setData({ saveUncertain: true });
        wx.showModal({ title: "保存结果待确认", content: "请返回商品列表，按套餐编码或名称核对后再操作，避免重复创建或覆盖。", showCancel: false });
        return;
      }
      wx.showToast({ title: getErrorMessage(error), icon: "none" });
    });
  }
});
