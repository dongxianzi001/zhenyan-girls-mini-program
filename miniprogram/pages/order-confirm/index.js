const checkoutService = require("../../services/checkout");
const productService = require("../../services/product");
const addressService = require("../../services/address");
const orderService = require("../../services/order");
const cartService = require("../../services/cart");
const { fenToYuan } = require("../../utils/money");

function getMessage(error) {
  const messages = {
    ADDRESS_NOT_FOUND: "请选择有效的收货地址",
    ADDRESS_FORBIDDEN: "收货地址不可用",
    PRODUCT_NOT_FOUND: "部分商品不存在",
    PRODUCT_DISABLED: "部分商品已下架",
    INSUFFICIENT_STOCK: "部分商品库存不足，请调整数量",
    MIN_PURCHASE_QUANTITY_NOT_MET: "商品数量未达到最低购买要求",
    MIN_PACKAGE_BUY_NOT_MET: "商品数量未达到最低购买组数",
    MAX_PACKAGE_BUY_EXCEEDED: "商品数量超过最大购买组数",
    INVALID_QUANTITY: "商品数量无效",
    EMPTY_CHECKOUT: "请选择需要结算的商品",
    INVALID_PACKAGE_ORDER: "套餐每笔订单仅可购买一套，请单独下单"
  };
  return messages[error.code] || "操作失败，请稍后重试";
}

function createClientRequestId() {
  return "order_" + Date.now() + "_" + Math.random().toString(36).slice(2, 10);
}

Page({
  data: {
    state: "loading",
    message: "",
    items: [],
    totalQuantity: 0,
    goodsAmountFen: 0,
    goodsAmountYuan: "0.00",
    freightFen: 0,
    freightYuan: "0.00",
    payAmountFen: 0,
    payAmountYuan: "0.00",
    selectedAddress: null,
    addressLoading: false,
    submitLoading: false
  },
  onLoad(options) {
    this.mode = options.mode;
    this.loadCheckout();
  },
  onShow() {
    this.loadAddress();
  },
  loadCheckout() {
    const checkout = checkoutService.getCheckout();
    if (!checkout || (this.mode && checkout.mode !== this.mode)) {
      this.checkout = null;
      this.setData({ state: "error", message: "结算商品信息无效" });
      return;
    }
    this.checkout = checkout;
    this.clientRequestId = createClientRequestId();
    this.setData({ state: "loading", message: "" });
    productService.validateCheckout(checkout.items).then((result) => {
      const freightFen = 0;
      const payAmountFen = result.goodsAmountFen + freightFen;
      this.setData({
        state: "success",
        items: result.items,
        totalQuantity: result.totalQuantity,
        goodsAmountFen: result.goodsAmountFen,
        goodsAmountYuan: result.goodsAmountYuan,
        freightFen,
        freightYuan: fenToYuan(freightFen),
        payAmountFen,
        payAmountYuan: fenToYuan(payAmountFen)
      });
    }).catch((error) => {
      this.setData({ state: "error", message: getMessage(error) });
    });
  },
  loadAddress() {
    const addressId = addressService.getSelectedAddressId();
    this.setData({ addressLoading: true });
    const request = addressId
      ? addressService.getAddress(addressId).then((result) => result.address)
      : addressService.getAddresses().then((result) => (result.list || []).find((item) => item.isDefault) || null);

    request.then((address) => {
      this.setData({ selectedAddress: address, addressLoading: false });
    }).catch(() => {
      if (addressId) {
        addressService.clearSelectedAddress();
        return addressService.getAddresses().then((result) => {
          this.setData({
            selectedAddress: (result.list || []).find((item) => item.isDefault) || null,
            addressLoading: false
          });
        });
      }
      this.setData({ selectedAddress: null, addressLoading: false });
      return null;
    }).catch(() => {
      this.setData({ selectedAddress: null, addressLoading: false });
    });
  },
  retry() {
    this.loadCheckout();
  },
  openAddress() {
    wx.navigateTo({ url: "/pages/address-list/index?mode=select" });
  },
  submitOrder() {
    if (this.data.submitLoading) {
      return;
    }
    if (!this.data.selectedAddress) {
      wx.showToast({ title: "请选择收货地址", icon: "none" });
      return;
    }
    if (this.data.state !== "success" || !this.checkout) {
      wx.showToast({ title: "商品信息无效，请重试", icon: "none" });
      return;
    }

    this.setData({ submitLoading: true });
    orderService.createOrder({
      items: this.checkout.items,
      addressId: this.data.selectedAddress._id,
      remark: "",
      clientRequestId: this.clientRequestId
    }).then((result) => {
      if (this.checkout.mode === "cart") {
        cartService.removeItems(this.checkout.items.map((item) => item.productId));
      }
      checkoutService.clearCheckout();
      addressService.clearSelectedAddress();
      wx.redirectTo({ url: "/pages/order-detail/index?orderId=" + result.order._id });
    }).catch((error) => {
      wx.showToast({ title: getMessage(error), icon: "none" });
    }).finally(() => {
      this.setData({ submitLoading: false });
    });
  }
});
