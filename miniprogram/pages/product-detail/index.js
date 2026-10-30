const cartService = require("../../services/cart");
const checkoutService = require("../../services/checkout");
const productService = require("../../services/product");
const userService = require("../../services/user");

function getMinimumQuantity(product) {
  return Number(product && (product.isGroupSale ? product.minPackageBuy : product.minPurchaseQuantity)) || 1;
}

function getMaximumQuantity(product) {
  return product && product.isGroupSale ? Number(product.maxPackageBuy) || 0 : 0;
}

Page({
  data: { status: "loading", errorMessage: "", product: null, quantity: 1, storefrontMode: "PACKAGE_ONLY", cartAdding: false, canPurchase: false, planPosition: "" },
  onLoad(options) {
    const productId = String(options.id || options.productId || "").trim();
    if (!productId) return this.setData({ status: "error", errorMessage: "商品参数无效" });
    this.productId = productId;
    const inviteCode = String(options.inviteCode || "").trim();
    if (inviteCode) getApp().acceptInviteFromOptions({ query: { inviteCode } });
    productService.getStorefrontConfig().then((config) => this.setData({ storefrontMode: config.storefrontMode })).catch(() => {});
    this.loadInviteCode();
    this.loadProduct();
  },
  loadInviteCode() {
    this.inviteCode = String(getApp().globalData && getApp().globalData.inviteCode || "");
    userService.getProfile().then((data) => {
      const user = data && (data.user || data);
      this.inviteCode = String(user && user.inviteCode || "").trim();
      if (getApp().globalData) getApp().globalData.inviteCode = this.inviteCode;
    }).catch(() => {});
  },
  loadProduct() {
    this.setData({ status: "loading", errorMessage: "" });
    productService.getProductDetail(this.productId).then((product) => {
      const minimum = getMinimumQuantity(product);
      const maximum = getMaximumQuantity(product);
      const allowedMaximum = maximum ? Math.min(Number(product.stock) || 0, maximum) : Number(product.stock) || 0;
      const quantity = product.isPackage ? 1 : Math.max(minimum, Math.min(this.data.quantity, allowedMaximum || minimum));
      wx.setNavigationBarTitle({ title: product.name || "商品详情" });
      this.setData({
        product,
        quantity,
        canPurchase: Number(product.stock) >= (product.isPackage ? 1 : minimum),
        planPosition: product.isPackage ? product.displaySubtitle : "",
        status: "success"
      });
      this.resolveShareImage(product.coverImage);
    }).catch((error) => this.setData({ status: "error", errorMessage: error.message || "商品加载失败" }));
  },
  resolveShareImage(fileID) {
    this.shareImageUrl = "";
    if (!fileID) return;
    if (String(fileID).indexOf("cloud://") !== 0) { this.shareImageUrl = fileID; return; }
    wx.cloud.getTempFileURL({ fileList: [fileID] }).then((result) => {
      const item = result.fileList && result.fileList[0];
      if (item && item.status === 0) this.shareImageUrl = item.tempFileURL || "";
    }).catch(() => {});
  },
  decreaseQuantity() {
    const product = this.data.product;
    const minimum = getMinimumQuantity(product);
    if (!product.isPackage && this.data.quantity > minimum) this.setData({ quantity: this.data.quantity - 1 });
  },
  increaseQuantity() {
    if (this.data.product.isPackage) return;
    const stock = Number(this.data.product.stock) || 0;
    const maximum = getMaximumQuantity(this.data.product);
    const allowedMaximum = maximum ? Math.min(stock, maximum) : stock;
    if (this.data.quantity < allowedMaximum) this.setData({ quantity: this.data.quantity + 1 });
    else wx.showToast({ title: "已达到当前库存上限", icon: "none" });
  },
  addToCart() {
    const product = this.data.product;
    if (this.data.cartAdding || !product || product.isPackage) return;
    if (!product || Number(product.stock) < 1) return wx.showToast({ title: "暂时缺货", icon: "none" });
    const existing = cartService.getCart().find((item) => item.productId === product._id);
    const totalQuantity = (existing ? existing.quantity : 0) + this.data.quantity;
    this.setData({ cartAdding: true });
    productService.validateCheckout([{ productId: product._id, quantity: totalQuantity }]).then((result) => {
      const validatedProduct = result.items && result.items[0];
      if (!validatedProduct) throw new Error("商品信息无效");
      cartService.addItem(validatedProduct, this.data.quantity);
      wx.showToast({ title: "已加入购物车", icon: "success" });
    }).catch((error) => {
      wx.showToast({ title: error.message || "加入购物车失败", icon: "none" });
    }).finally(() => this.setData({ cartAdding: false }));
  },
  buyNow() {
    const product = this.data.product;
    if (!product) return wx.showToast({ title: "商品信息无效", icon: "none" });
    const quantity = product.isPackage ? 1 : this.data.quantity;
    const minimum = getMinimumQuantity(product);
    if (Number(product.stock) < quantity) return wx.showToast({ title: "暂时缺货", icon: "none" });
    if (!product.isPackage && quantity < minimum) return wx.showToast({ title: `最低 ${minimum}${product.saleUnit}起购`, icon: "none" });
    try {
      if (!checkoutService.saveCheckout("buyNow", [{ productId: product._id, quantity }])) throw new Error("结算商品信息无效");
      wx.navigateTo({ url: "/pages/order-confirm/index?mode=buyNow" });
    } catch (error) { wx.showToast({ title: error.message || "暂无法发起结算", icon: "none" }); }
  },
  openCart() { wx.navigateTo({ url: "/pages/cart/index" }); },
  onShareAppMessage() {
    const product = this.data.product || {};
    let path = `/pages/product-detail/index?id=${encodeURIComponent(this.productId || "")}`;
    const inviteCode = this.inviteCode || String(getApp().globalData && getApp().globalData.inviteCode || "");
    if (inviteCode) path += `&inviteCode=${encodeURIComponent(inviteCode)}`;
    const share = {
      title: product.name || "臻颜少女",
      desc: product.isPackage ? "开启美丽事业" : (product.subtitle || "臻颜少女精选好物"),
      path
    };
    if (this.shareImageUrl) share.imageUrl = this.shareImageUrl;
    return share;
  }
});
