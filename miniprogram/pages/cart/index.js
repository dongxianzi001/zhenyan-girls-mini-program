const cartService = require("../../services/cart");
const checkoutService = require("../../services/checkout");
const { fenToYuan } = require("../../utils/money");
const productService = require("../../services/product");
const SELECTED_CATEGORY_KEY = "BEAUTY_SELECTED_CATEGORY_V1";

function getErrorMessage(error) {
  const messages = {
    PRODUCT_NOT_FOUND: "商品已不存在",
    PRODUCT_DISABLED: "商品已下架",
    INSUFFICIENT_STOCK: "商品库存不足，请调整数量",
    MIN_PURCHASE_QUANTITY_NOT_MET: error && error.message || "未达到最低购买数量",
    MIN_PACKAGE_BUY_NOT_MET: error && error.message || "未达到最低购买组数",
    MAX_PACKAGE_BUY_EXCEEDED: error && error.message || "超过最大购买组数",
    INVALID_PACKAGE_ORDER: "套餐请单独直接购买"
  };
  return messages[error && error.code] || (error && error.message) || "暂时无法操作，请稍后重试";
}

function buildSummary(cart) {
  const availableItems = cart.filter((item) => item.available);
  const selectedItems = availableItems.filter((item) => item.selected);
  const goodsAmountFen = selectedItems.reduce((total, item) => total + Number(item.priceFen || 0) * item.quantity, 0);
  return {
    allSelected: availableItems.length > 0 && selectedItems.length === availableItems.length,
    selectedCount: selectedItems.reduce((total, item) => total + item.quantity, 0),
    goodsAmountYuan: fenToYuan(goodsAmountFen)
  };
}

Page({
  data: {
    cart: [],
    isEmpty: true,
    allSelected: false,
    selectedCount: 0,
    goodsAmountYuan: "0.00",
    checkoutLoading: false,
    cartLoading: false,
    recommendations: []
  },
  onLoad() {
    this.loadRecommendations();
  },
  onShow() {
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar) tabBar.setSelected("/pages/cart/index");
    this.refreshCart();
  },
  onHide() {
    this.cartRequestId = (this.cartRequestId || 0) + 1;
    this.setData({ cartLoading: false });
  },
  goShopping() {
    wx.setStorageSync(SELECTED_CATEGORY_KEY, "PACKAGE");
    wx.switchTab({ url: "/pages/category/index" });
  },
  openProduct(event) { wx.navigateTo({ url: "/pages/product-detail/index?id=" + event.currentTarget.dataset.id }); },
  loadRecommendations() {
    if (this.recommendationPromise) return this.recommendationPromise;
    this.recommendationPromise = productService.getRecommendedProducts({ productType: "PACKAGE", pageSize: 4 })
      .then((result) => this.setData({ recommendations: result.list || [] }))
      .catch(() => this.setData({ recommendations: [] }))
      .finally(() => { this.recommendationPromise = null; });
    return this.recommendationPromise;
  },
  applyCart(cart) {
    const summary = buildSummary(cart);
    this.setData(Object.assign({ cart, isEmpty: !cart.length }, summary));
  },
  refreshCart() {
    const requestId = (this.cartRequestId || 0) + 1;
    this.cartRequestId = requestId;
    const localCart = cartService.getCart();
    if (!localCart.length) {
      this.applyCart([]);
      this.setData({ cartLoading: false });
      return Promise.resolve();
    }
    this.setData({ cartLoading: true });
    return productService.validateCart(localCart.map((item) => ({ productId: item.productId, quantity: item.quantity }))).then((result) => {
      if (requestId !== this.cartRequestId) return;
      const statusMap = (result.items || []).reduce((map, item) => { map[item.productId] = item; return map; }, {});
      let selectionChanged = false;
      const cart = localCart.map((item) => {
        const status = statusMap[item.productId] || {};
        const product = status.product || {};
        const available = status.available === true;
        if (!available && item.selected) selectionChanged = true;
        return Object.assign({}, item, product, {
          productId: item.productId,
          quantity: item.quantity,
          selected: available ? item.selected : false,
          available,
          reasonCode: status.reasonCode || "PRODUCT_UNAVAILABLE",
          reasonMessage: status.reasonMessage || "暂不可购买",
          priceYuan: fenToYuan(Number(product.priceFen !== undefined ? product.priceFen : item.priceFen) || 0),
          minPurchaseQuantity: Number(product.minPurchaseQuantity) || item.minPurchaseQuantity || 1
        });
      });
      if (selectionChanged) {
        cartService.saveCart(localCart.map((item) => Object.assign({}, item, { selected: statusMap[item.productId] && statusMap[item.productId].available ? item.selected : false })));
      }
      this.applyCart(cart);
    }).catch(() => {
      if (requestId !== this.cartRequestId) return;
      this.applyCart(localCart.map((item) => Object.assign({}, item, {
        available: false,
        reasonCode: "NETWORK_ERROR",
        reasonMessage: "商品状态暂时无法确认",
        priceYuan: fenToYuan(item.priceFen)
      })));
    }).finally(() => {
      if (requestId === this.cartRequestId) this.setData({ cartLoading: false });
    });
  },
  toggleItem(event) {
    if (this.data.cartLoading || this.data.checkoutLoading) return;
    const item = this.data.cart.find((cartItem) => cartItem.productId === event.currentTarget.dataset.id);
    if (!item || !item.available) return;
    cartService.setItemSelected(item.productId, !item.selected);
    this.refreshCart();
  },
  toggleAll() {
    if (this.data.cartLoading || this.data.checkoutLoading) return;
    const selected = !this.data.allSelected;
    const validIds = this.data.cart.filter((item) => item.available).map((item) => item.productId);
    const cart = cartService.getCart().map((item) => Object.assign({}, item, { selected: validIds.indexOf(item.productId) >= 0 ? selected : false }));
    cartService.saveCart(cart);
    this.refreshCart();
  },
  changeQuantity(event) {
    if (this.data.cartLoading || this.data.checkoutLoading) return;
    const productId = event.currentTarget.dataset.id;
    const delta = Number(event.currentTarget.dataset.delta);
    const item = this.data.cart.find((cartItem) => cartItem.productId === productId);
    if (!item || !item.available || !Number.isInteger(delta)) return;
    const nextQuantity = item.quantity + delta;
    const minQuantity = item.isGroupSale ? (Number(item.minPackageBuy) || 1) : (Number(item.minPurchaseQuantity) || 1);
    const stock = Number(item.stock);
    if (nextQuantity < minQuantity) {
      wx.showToast({ title: item.isGroupSale ? `最低 ${minQuantity}${item.packageUnit}` : `最低 ${minQuantity} 件起购`, icon: "none" });
      return;
    }
    if (item.isGroupSale && Number(item.maxPackageBuy) && nextQuantity > Number(item.maxPackageBuy)) {
      wx.showToast({ title: `最多购买 ${item.maxPackageBuy}${item.packageUnit}`, icon: "none" });
      return;
    }
    if (!Number.isInteger(stock) || nextQuantity > stock) {
      wx.showToast({ title: "已达到当前可售库存", icon: "none" });
      return;
    }
    try {
      cartService.updateQuantity(productId, nextQuantity);
      this.refreshCart();
    } catch (error) {
      wx.showToast({ title: getErrorMessage(error), icon: "none" });
    }
  },
  removeItem(event) {
    if (this.data.cartLoading || this.data.checkoutLoading) return;
    const productId = event.currentTarget.dataset.id;
    wx.showModal({
      title: "删除商品",
      content: "确定从购物车删除该商品吗？",
      success: (result) => {
        if (result.confirm) {
          cartService.removeItem(productId);
          this.refreshCart();
        }
      }
    });
  },
  checkout() {
    if (this.data.checkoutLoading || this.data.cartLoading) return;
    const items = this.data.cart.filter((item) => item.selected && item.available).map((item) => ({ productId: item.productId, quantity: item.quantity }));
    if (!items.length) {
      wx.showToast({ title: "请选择需要结算的商品", icon: "none" });
      return;
    }
    this.setData({ checkoutLoading: true });
    productService.validateCheckout(items).then((result) => {
      const checkout = checkoutService.saveCheckout("cart", result.items.map((item) => ({ productId: item.productId, quantity: item.quantity })));
      if (!checkout) throw new Error("结算商品信息无效");
      wx.navigateTo({ url: "/pages/order-confirm/index?mode=cart" });
    }).catch((error) => {
      wx.showToast({ title: getErrorMessage(error), icon: "none" });
      this.refreshCart();
    }).finally(() => this.setData({ checkoutLoading: false }));
  }
});
