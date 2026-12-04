const { fenToYuan } = require("../utils/money");
const { formatDateTime } = require("../utils/date");
const { getOrderStatusMeta } = require("../config/order");
const cloud = require("../utils/cloud");
const userService = require("./user");

const ORDER_MESSAGES = {
  V3_MEMBER_NOT_READY: "请先完成会员初始化",
  V3_PACKAGE_ONLY: "商城目前仅支持套餐购买"
};

function stagedError(error, stage, fallbackCode, fallbackMessage) {
  const value = error instanceof Error ? error : new Error(fallbackMessage);
  value.code = value.code || fallbackCode;
  value.orderStage = stage;
  return value;
}

function isDevelopEnvironment() {
  const environment = cloud.getCloudEnvironment();
  return Boolean(environment && environment.envVersion === "develop");
}

function logConfirmReceiptError(error) {
  if (!isDevelopEnvironment()) return;
  console.error("[order-confirm-receipt]", {
    stage: error && error.orderStage || "UNKNOWN",
    code: error && error.code || "UNKNOWN",
    message: String(error && error.message || "订单确认失败").slice(0, 160)
  });
}

async function callOrderApi(action, data) {
  try {
    await userService.ensureCurrentUserReady();
  } catch (error) {
    throw stagedError(error, "USER_BOOTSTRAP_FAILED", "USER_BOOTSTRAP_FAILED", "用户资料初始化失败，请重新加载");
  }
  let response;
  try {
    response = await cloud.callFunction({ name: "orderApi", data: Object.assign({ action }, data || {}) });
  } catch (error) {
    throw stagedError(error, "CALL_FUNCTION_FAILED", "CALL_FUNCTION_FAILED", "订单服务连接失败，请稍后重试");
  }
  const result = response && response.result || {};
  if (!result.success) {
    const error = new Error(ORDER_MESSAGES[result.code] || result.message || "订单服务暂不可用，请稍后重试");
    error.code = result.code || "INTERNAL_ERROR";
    throw stagedError(error, "ORDER_API_BUSINESS_ERROR", error.code, error.message);
  }
  return result.data;
}

function toViewOrder(order) {
  const source = order || {};
  const isPackageOrder = source.businessType === "PACKAGE_ORDER" || source.productType === "PACKAGE";
  const statusMeta = getOrderStatusMeta(source.status);
  const items = (source.items || []).map((item) => {
    const saleMode = String(item.saleMode || "").toLowerCase() === "package" ? "package" : "normal";
    const packageUnit = String(item.packageUnit || "组");
    const packageQuantity = Number(item.packageQuantity) || 0;
    const quantity = Number(item.quantity) || 0;
    return Object.assign({}, item, {
      saleMode,
      isGroupSale: saleMode === "package",
      packageUnit,
      packageQuantity,
      saleUnit: saleMode === "package" ? packageUnit : "件",
      actualQuantity: Number(item.actualQuantity) || (saleMode === "package" ? quantity * packageQuantity : quantity),
      saleSummary: saleMode === "package" ? `${packageQuantity}盒/${packageUnit}` : "",
      priceYuan: fenToYuan(item.priceFen),
      subtotalYuan: fenToYuan(item.subtotalFen)
    });
  });
  return Object.assign({}, source, {
    items,
    goodsAmountYuan: fenToYuan(source.goodsAmountFen),
    freightYuan: fenToYuan(source.freightFen),
    payAmountYuan: fenToYuan(source.payAmountFen),
    statusText: statusMeta.label,
    statusType: statusMeta.type,
    statusNote: source.economicDomain === "V3" && source.status === "SHIPPED"
      ? "收到商品后可确认收货，未确认的订单发货满7天后自动确认"
      : statusMeta.note,
    canCancel: source.economicDomain === "V3" && statusMeta.userActions.indexOf("cancel") >= 0,
    canPay: source.economicDomain === "V3" && statusMeta.userActions.indexOf("pay") >= 0,
    canRequestRefund: statusMeta.userActions.indexOf("requestRefund") >= 0,
    canConfirmReceipt: source.economicDomain === "V3" && source.status === "SHIPPED",
    createdAtText: formatDateTime(source.createdAt),
    paidAtText: formatDateTime(source.paidAt),
    paymentDeclaredAtText: formatDateTime(source.paymentDeclaration && source.paymentDeclaration.declaredAt),
    refundRequestedAtText: formatDateTime(source.refundRequest && source.refundRequest.requestedAt),
    refundAmountYuan: source.refundRequest && Number.isSafeInteger(source.refundRequest.amountFen) && source.refundRequest.amountFen >= 0
      ? fenToYuan(source.refundRequest.amountFen) : "",
    refundedAtText: formatDateTime(source.refundedAt),
    shippedAtText: formatDateTime(source.shippedAt),
    receivedAtText: formatDateTime(source.receivedAt),
    closedAtText: formatDateTime(source.closedAt),
    shippingInfo: source.shippingInfo || { company: "", trackingNo: "" },
    isPackageOrder,
    quantityUnit: isPackageOrder ? "套" : (items.length === 1 ? items[0].saleUnit : "件"),
    packageItemsSnapshot: Array.isArray(source.packageItemsSnapshot) ? source.packageItemsSnapshot : []
  });
}

function createOrder(data) {
  return callOrderApi("createOrder", data).then((result) => ({
    order: toViewOrder(result.order)
  }));
}

function findMyOrderByRequest(clientRequestId) {
  return callOrderApi("findMyOrderByRequest", { clientRequestId });
}

function getMyOrders(options) {
  return callOrderApi("listMyOrders", options).then((result) => Object.assign({}, result, {
    list: (result.list || []).map(toViewOrder)
  }));
}

function getOrderDetail(orderId) {
  return callOrderApi("getOrderDetail", { orderId }).then((result) => {
    const order = toViewOrder(result.order);
    if (result.order?.legacyReceiptAvailable === true && order.status === "SHIPPED") {
      order.canConfirmReceipt = true;
    }
    return { order };
  });
}

function cancelOrder(orderId) {
  return callOrderApi("cancelOrder", { orderId }).then((result) => ({
    order: toViewOrder(result.order)
  }));
}

function confirmReceipt(orderId) {
  const normalizedOrderId = String(orderId || "").trim();
  if (!normalizedOrderId) {
    const error = stagedError(null, "INVALID_ORDER_ID", "INVALID_ORDER_ID", "订单参数无效");
    logConfirmReceiptError(error);
    return Promise.reject(error);
  }
  return callOrderApi("confirmReceipt", { orderId: normalizedOrderId })
    .then((result) => ({
      order: toViewOrder(result.order),
      receiptCompleted: result.receiptCompleted === true,
      rewardProcessingStatus: String(result.rewardProcessingStatus || ""),
      rewardProcessingIncomplete: result.rewardProcessingIncomplete === true
    }))
    .catch((error) => {
      logConfirmReceiptError(error);
      throw error;
    });
}

function getPaymentInfo(orderId) {
  return callOrderApi("getPaymentInfo", { orderId }).then((result) => Object.assign({}, result, {
    order: toViewOrder(result.order)
  }));
}

function submitPaymentDeclaration(data) {
  return callOrderApi("submitPaymentDeclaration", data).then((result) => ({
    order: toViewOrder(result.order),
    alreadySubmitted: result.alreadySubmitted === true
  }));
}

function requestRefund(data) {
  return callOrderApi("requestRefund", data).then((result) => ({ order: toViewOrder(result.order) }));
}

function getMyOrderSummary() {
  return callOrderApi("getMyOrderSummary");
}

module.exports = {
  toViewOrder,
  createOrder,
  findMyOrderByRequest,
  getMyOrders,
  getOrderDetail,
  cancelOrder,
  confirmReceipt,
  getPaymentInfo,
  submitPaymentDeclaration,
  requestRefund,
  getMyOrderSummary
};
