const checkoutService = require("../../services/checkout");
const productService = require("../../services/product");
const addressService = require("../../services/address");
const orderService = require("../../services/order");
const cartService = require("../../services/cart");
const { fenToYuan } = require("../../utils/money");
const { withTimeout } = require("../../utils/timeout");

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
    INVALID_CHECKOUT_AMOUNT: "商品数量或金额异常，请调整后重试",
    REQUEST_TIMEOUT: "请求超时，请重试",
    EMPTY_CHECKOUT: "请选择需要结算的商品",
    INVALID_PACKAGE_ORDER: "不同套餐暂不支持合并下单，请分别购买",
    V3_MIXED_PACKAGE_NOT_READY: "不同套餐暂不支持合并下单，请分别购买",
    V3_PACKAGE_CONFIGURATION_NOT_READY: "套餐配置暂不可用，请联系客服",
    ORDER_PRICE_CHANGED: "商品价格已变化，请重新确认订单",
    ORDER_RETRY_REVIEW_REQUIRED: "请前往订单列表核对已有订单",
    ORDER_REQUEST_MISMATCH: "下单信息已变化，请前往订单列表核对"
  };
  return messages[error.code] || "操作失败，请稍后重试";
}

function orderResultUncertain(error) {
  return !error || !error.code || error.orderStage === "CALL_FUNCTION_FAILED"
    || ["INTERNAL_ERROR", "REQUEST_TIMEOUT", "ORDER_RETRY_REVIEW_REQUIRED", "ORDER_REQUEST_MISMATCH"].includes(error.code);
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
    addressError: "",
    submitLoading: false,
    createdOrderId: "",
    pendingLookup: false,
    lookupLoading: false
  },
  onLoad(options) {
    this.mode = options.mode;
    this.loadCheckout();
  },
  onShow() {
    this.loadAddress();
  },
  loadCheckout() {
    const revision = this.checkoutRevision = (this.checkoutRevision || 0) + 1;
    const checkout = checkoutService.getCheckout();
    if (!checkout || (this.mode && checkout.mode !== this.mode)) {
      this.checkout = null;
      this.setData({ state: "error", message: "结算商品信息无效" });
      return;
    }
    this.checkout = checkout;
    this.clientRequestId = checkout.clientRequestId;
    this.setData({ state: "loading", message: "", pendingLookup: checkout.pending === true });
    return withTimeout(productService.validateCheckout(checkout.items), 12000).then((result) => {
      if (revision !== this.checkoutRevision) return;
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
      if (revision !== this.checkoutRevision) return;
      this.setData({ state: "error", message: getMessage(error) });
    });
  },
  loadAddress() {
    const revision = this.addressRevision = (this.addressRevision || 0) + 1;
    const addressId = addressService.getSelectedAddressId();
    this.setData({ addressLoading: true, addressError: "", selectedAddress: null });
    const request = addressId
      ? addressService.getAddress(addressId).then((result) => result.address)
      : addressService.getAddresses().then((result) => (result.list || []).find((item) => item.isDefault) || null);

    return withTimeout(request, 12000).then((address) => {
      if (revision !== this.addressRevision) return;
      this.setData({ selectedAddress: address, addressLoading: false });
    }).catch((error) => {
      if (revision !== this.addressRevision) return;
      if (addressId && error && error.code === "ADDRESS_NOT_FOUND") {
        if (addressService.getSelectedAddressId() === addressId) addressService.clearSelectedAddress();
        this.setData({ selectedAddress: null, addressLoading: false, addressError: "收货地址已失效，请重新选择" });
        return;
      }
      this.setData({ selectedAddress: null, addressLoading: false, addressError: "收货地址加载失败，请重试或重新选择" });
    });
  },
  retry() {
    this.loadCheckout();
  },
  openAddress() {
    if (this.data.submitLoading || this.data.lookupLoading || this.data.createdOrderId) return;
    wx.navigateTo({ url: "/pages/address-list/index?mode=select" });
  },
  findPendingOrder() {
    if (this.data.lookupLoading || this.data.submitLoading || this.data.createdOrderId || !this.clientRequestId) return;
    this.setData({ lookupLoading: true });
    return withTimeout(orderService.findMyOrderByRequest(this.clientRequestId), 12000).then((result) => {
      if (!result || !result.orderId) return wx.showModal({ title: "暂未查到订单", content: "请求可能仍在处理中，请稍后再次查询或联系平台；暂勿重复下单。", showCancel: false });
      this.setData({ createdOrderId: result.orderId, pendingLookup: false });
      try { checkoutService.clearCheckout(this.clientRequestId); } catch (_) { /* The order already exists. */ }
      if (this.checkout && this.checkout.mode === "cart") {
        wx.showModal({ title: "订单已找到", content: "购物车中的商品可能仍保留，请确认后再下单。", showCancel: false,
          complete: () => this.openCreatedOrder() });
      } else this.openCreatedOrder();
    }).catch(() => wx.showToast({ title: "查询失败，请稍后重试", icon: "none" }))
      .finally(() => this.setData({ lookupLoading: false }));
  },
  submitOrder() {
    if (this.data.submitLoading || this.data.lookupLoading) {
      return;
    }
    if (this.data.createdOrderId) {
      this.openCreatedOrder();
      return;
    }
    if (this.data.addressLoading || this.data.addressError) {
      wx.showToast({ title: "请先确认收货地址", icon: "none" });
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

    const checkout = this.checkout;
    const wasPending = checkout.pending === true;
    const cartSnapshot = checkout.mode === "cart" ? cartService.getCart() : null;
    try { checkoutService.setCheckoutPending(this.clientRequestId, true); this.checkout.pending = true; }
    catch (_) { wx.showToast({ title: "无法保存下单状态，请重新确认订单", icon: "none" }); return; }
    this.setData({ submitLoading: true });
    withTimeout(orderService.createOrder({
      items: this.checkout.items,
      addressId: this.data.selectedAddress._id,
      expectedGoodsAmountFen: this.data.goodsAmountFen,
      remark: "",
      clientRequestId: this.clientRequestId
    }), 12000).then((result) => {
      const orderId = result && result.order && result.order._id;
      if (!orderId) throw Object.assign(new Error("订单状态待核对"), { code: "ORDER_RETRY_REVIEW_REQUIRED" });
      this.checkout.pending = false;
      this.setData({ createdOrderId: orderId });
      if (checkout.mode === "cart") {
        try { cartService.removeUnchangedItems(cartSnapshot, checkout.items); } catch (_) { /* The order already exists. */ }
      }
      try { checkoutService.clearCheckout(this.clientRequestId); } catch (_) { /* The order already exists. */ }
      try { addressService.clearSelectedAddress(); } catch (_) { /* The order already exists. */ }
      this.openCreatedOrder();
    }).catch((error) => {
      if (error && error.code === "ORDER_PRICE_CHANGED") this.loadCheckout();
      if (wasPending || orderResultUncertain(error)) {
        this.setData({ pendingLookup: true });
        wx.showModal({ title: "订单状态待确认", content: "请先查看订单列表，确认是否已经创建。也可留在本页重试，请勿重新下单以免重复。",
          confirmText: "查看订单", cancelText: "留在本页", success: ({ confirm }) => {
            if (confirm) wx.navigateTo({ url: "/pages/order-list/index" });
          } });
      } else {
        try { checkoutService.setCheckoutPending(this.clientRequestId, false); this.checkout.pending = false; }
        catch (_) { /* Keep the in-memory marker aligned with the persisted one. */ }
        wx.showToast({ title: getMessage(error), icon: "none" });
      }
    }).finally(() => {
      this.setData({ submitLoading: false });
    });
  },
  openCreatedOrder() {
    wx.redirectTo({
      url: "/pages/order-detail/index?orderId=" + encodeURIComponent(this.data.createdOrderId),
      fail: () => wx.showToast({ title: "订单已创建，请点击查看订单", icon: "none" })
    });
  }
});
