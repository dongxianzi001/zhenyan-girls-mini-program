const cloud = require("wx-server-sdk");
const { resolveWechatOpenId } = require("./_shared/wechat-identity");
const { ORDER_STATUS, canTransition } = require("./constants");
const { AGENT_LEVEL, PERFORMANCE_TRANSACTION_MAX_ATTEMPTS, getQualificationRules, getPeriodKey, recordPerformanceIfNeeded } = require("./_shared/performance");
const { BUSINESS_TYPE, PRODUCT_TYPE } = require("./_shared/product-model");
const { normalizeRewardProcessing, processOrderRewards } = require("./_shared/order-reward-processing");
const { getRewardRules, resolveRewardRuleVersion } = require("./_shared/reward-rule-version");
const { claimTransactionNo, normalizeThirdPartyTransactionNo } = require("./_shared/payment-transaction");
const { runTransactionWithRetry } = require("./_shared/transaction-retry");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const ORDERS = "orders";
const ADDRESSES = "addresses";
const AGENT_PROFILES = "agentProfiles";
const QUARTERLY_PERFORMANCE = "quarterlyPerformance";
const SETTINGS = "systemSettings";
const MAX_PAGE_SIZE = 50;
const TEST_ENV_ID = "zhenyan-test-d2grtc0azb3718b06";
const WHOLE_OBJECT_FIELDS = [
  "paymentDeclaration",
  "paymentReview",
  "refundRequest",
  "refundReview",
  "shippingInfo",
  "umbrellaRewardProcessing",
  "rewardProcessing"
];

function success(data) {
  return { success: true, data };
}

function failure(code, message) {
  return { success: false, code, message };
}

function createBusinessError(code, message) {
  const error = new Error(message);
  error.isBusinessError = true;
  error.code = code;
  return error;
}

function replaceWholeObjects(data) {
  const result = Object.assign({}, data || {});
  WHOLE_OBJECT_FIELDS.forEach((field) => {
    if (result[field] && typeof result[field] === "object") {
      result[field] = db.command.set(result[field]);
    }
  });
  return result;
}

function assertTestTransactionNo(normalizedTransactionNo) {
  const runtimeEnv = String(process.env.TCB_ENV || process.env.SCF_NAMESPACE || "").trim();
  if (runtimeEnv === TEST_ENV_ID && !normalizedTransactionNo.startsWith("TEST_TX_")) {
    throw createBusinessError("INVALID_TEST_TRANSACTION", "测试环境交易单号必须以 TEST_TX_ 开头");
  }
}

function getParams(event) {
  return event.data && typeof event.data === "object"
    ? Object.assign({}, event, event.data)
    : event;
}

function getOpenid() {
  return resolveWechatOpenId(cloud, createBusinessError);
}

function normalizePage(value, defaultValue) {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : defaultValue;
}

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50) {
    throw createBusinessError("INVALID_REQUEST", "结算商品信息无效");
  }
  const quantities = {};
  items.forEach((item) => {
    const productId = String(item && item.productId || "").trim();
    const quantity = Number(item && item.quantity);
    if (!productId || !Number.isInteger(quantity) || quantity < 1) {
      throw createBusinessError("INVALID_QUANTITY", "商品数量无效");
    }
    quantities[productId] = (quantities[productId] || 0) + quantity;
  });
  return Object.keys(quantities).map((productId) => ({
    productId,
    quantity: quantities[productId]
  }));
}

function normalizeClientRequestId(value) {
  const clientRequestId = String(value || "").trim();
  if (!clientRequestId || clientRequestId.length > 100) {
    throw createBusinessError("INVALID_REQUEST", "请求标识无效");
  }
  return clientRequestId;
}

function getAddressId(value) {
  const addressId = String(value || "").trim();
  if (!addressId) {
    throw createBusinessError("ADDRESS_NOT_FOUND", "请选择收货地址");
  }
  return addressId;
}

function createOrderNo() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  const datePart = String(date.getFullYear()) + pad(date.getMonth() + 1) + pad(date.getDate())
    + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
  const randomPart = String(Math.floor(Math.random() * 1000000)).padStart(6, "0");
  return datePart + randomPart;
}

async function findOrderByRequest(openid, clientRequestId) {
  const result = await db.collection(ORDERS)
    .where({ openid, clientRequestId })
    .limit(1)
    .get();
  return result.data[0] || null;
}

async function getOwnedAddress(openid, addressId) {
  const result = await db.collection(ADDRESSES)
    .where({ _id: addressId })
    .limit(1)
    .get();
  const address = result.data[0];
  if (!address) {
    throw createBusinessError("ADDRESS_NOT_FOUND", "收货地址不存在");
  }
  if (address.openid !== openid) {
    throw createBusinessError("ADDRESS_FORBIDDEN", "无权使用该收货地址");
  }
  return address;
}

function getOrderId(value) {
  const orderId = String(value || "").trim();
  if (!orderId) {
    throw createBusinessError("INVALID_REQUEST", "订单参数无效");
  }
  return orderId;
}

async function getOrderById(orderId) {
  const result = await db.collection(ORDERS).where({ _id: orderId }).limit(1).get();
  return result.data[0] || null;
}

async function getOwnedOrder(openid, orderId) {
  const order = await getOrderById(orderId);
  if (!order) {
    throw createBusinessError("ORDER_NOT_FOUND", "订单不存在");
  }
  if (order.openid !== openid) {
    throw createBusinessError("ORDER_FORBIDDEN", "无权操作该订单");
  }
  return order;
}

async function getTransactionOwnedOrder(transaction, openid, orderId) {
  const result = await transaction.collection(ORDERS).where({ _id: orderId }).limit(1).get();
  const order = result.data[0];
  if (!order) throw createBusinessError("ORDER_NOT_FOUND", "订单不存在");
  if (order.openid !== openid) throw createBusinessError("ORDER_FORBIDDEN", "无权操作该订单");
  return order;
}

function normalizeDateTime(value) {
  const input = String(value || "").trim();
  const date = input ? new Date(input) : new Date();
  if (Number.isNaN(date.getTime())) {
    throw createBusinessError("INVALID_PAYMENT_TIME", "付款时间无效");
  }
  return date;
}

function normalizePaymentDeclaration(params) {
  const payerName = String(params.payerName || "").trim();
  const thirdPartyTransactionNo = normalizeThirdPartyTransactionNo(params.thirdPartyTransactionNo);
  const proofImage = String(params.proofImage || "").trim();
  if (!payerName || payerName.length > 50) {
    throw createBusinessError("INVALID_PAYER_NAME", "请填写付款人姓名或昵称");
  }
  if (proofImage && proofImage.length > 500) {
    throw createBusinessError("INVALID_PAYMENT_PROOF", "付款凭证无效");
  }
  if (!thirdPartyTransactionNo || thirdPartyTransactionNo.length > 100) {
    throw createBusinessError("INVALID_THIRD_PARTY_TRANSACTION", "请填写第三方交易单号");
  }
  assertTestTransactionNo(thirdPartyTransactionNo);
  if (params.confirmed !== true) {
    throw createBusinessError("PAYMENT_DECLARATION_NOT_CONFIRMED", "请确认已完成本订单付款");
  }
  return { payerName, thirdPartyTransactionNo, paymentTime: normalizeDateTime(params.paymentTime), proofImage };
}

function normalizeRefundRequest(params, order) {
  const reason = String(params.reason || "").trim();
  const contact = String(params.contact || "").trim();
  if (!reason || reason.length > 300) {
    throw createBusinessError("INVALID_REFUND_REASON", "请填写退款原因");
  }
  if (contact.length > 50) {
    throw createBusinessError("INVALID_REFUND_CONTACT", "联系电话无效");
  }
  return { reason, contact, amountFen: Number(order.payAmountFen) || 0 };
}

async function getThirdPartyPaymentConfig() {
  const result = await db.collection(SETTINGS).where({ key: "thirdPartyPayment" }).limit(1).get();
  const value = result.data[0] && result.data[0].value;
  return {
    qrCodeImage: String(value && value.qrCodeImage || "").trim(),
    instructions: String(value && value.instructions || "").trim()
  };
}

function isExpiredPendingOrder(order) {
  if (!order || order.status !== ORDER_STATUS.PENDING_PAYMENT || !order.createdAt) {
    return false;
  }
  const createdAt = new Date(order.createdAt).getTime();
  return Number.isFinite(createdAt) && Date.now() >= createdAt + 24 * 60 * 60 * 1000;
}

function logStatusChange(order, newStatus, action) {
  console.log("[order-status-change]", JSON.stringify({
    orderNo: order.orderNo,
    orderId: order._id,
    oldStatus: order.status,
    newStatus,
    action
  }));
}

async function closeExpiredOrderIfNeeded(order) {
  if (!isExpiredPendingOrder(order)) {
    return order;
  }
  const previousOrder = {
    _id: order._id,
    orderNo: order.orderNo,
    status: order.status
  };
  const updateResult = await db.collection(ORDERS)
    .where({ _id: order._id, status: ORDER_STATUS.PENDING_PAYMENT })
    .update({
      data: {
        status: ORDER_STATUS.CLOSED,
        closedAt: db.serverDate(),
        closedReason: "PAYMENT_TIMEOUT",
        closedBy: "SYSTEM",
        updatedAt: db.serverDate()
      }
    });
  const updated = await getOrderById(order._id);
  if (updateResult.stats && updateResult.stats.updated > 0 && updated && updated.status === ORDER_STATUS.CLOSED) {
    logStatusChange(previousOrder, ORDER_STATUS.CLOSED, "expireOrder");
  }
  return updated || order;
}

async function transitionOwnedOrder(openid, orderId, expectedStatus, nextStatus, action, fields, errorCode) {
  if (nextStatus === ORDER_STATUS.RECEIVED) {
    const [rules, qualificationRules] = await Promise.all([getRewardRules(db), getQualificationRules(db)]);
    const receivedAt = new Date();
    await runTransactionWithRetry(db, async (transaction) => {
      const current = await getTransactionOwnedOrder(transaction, openid, orderId);
      const inFlightIds = String(process.env.V3_LEGACY_SHIPPED_ORDER_IDS || "").split(",").map((id) => id.trim());
      if (!inFlightIds.includes(current._id) || current.economicDomain === "V3" || current.isTestData === true
        || ["FORMAL", "TEST_SIMULATION"].includes(current.fundDomain)) {
        throw createBusinessError("HISTORICAL_ORDER_READ_ONLY", "该历史订单仅供查询");
      }
      if (current.status !== expectedStatus || !canTransition(current.status, nextStatus)) {
        throw createBusinessError(errorCode || "INVALID_ORDER_STATUS", "当前订单状态不允许此操作");
      }
      const rewardRuleVersion = resolveRewardRuleVersion(Object.assign({}, current, { receivedAt }), rules);
      const rewardProcessing = normalizeRewardProcessing(current.rewardProcessing, {
        status: "PENDING",
        rewardRuleVersion,
        startedAt: null,
        completedAt: null,
        lastErrorCode: "",
        updatedAt: db.serverDate()
      });
      const receivedOrder = Object.assign({}, current, fields || {}, {
        status: nextStatus,
        receivedAt,
        rewardRuleVersion,
        rewardProcessing
      });
      await transaction.collection(ORDERS).doc(orderId).update({ data: Object.assign({}, fields || {}, {
        status: nextStatus,
        receivedAt,
        rewardRuleVersion,
        rewardRuleVersionFrozenAt: db.serverDate(),
        rewardProcessing: db.command.set(rewardProcessing),
        updatedAt: db.serverDate()
      }) });
      await recordPerformanceIfNeeded({ db, order: receivedOrder, transaction, rules: qualificationRules });
    }, { step: "receive-order", maxAttempts: PERFORMANCE_TRANSACTION_MAX_ATTEMPTS });
    return getOwnedOrder(openid, orderId);
  }
  let order = await getOwnedOrder(openid, orderId);
  order = await closeExpiredOrderIfNeeded(order);
  if (order.status !== expectedStatus || !canTransition(order.status, nextStatus)) {
    throw createBusinessError(errorCode || "INVALID_ORDER_STATUS", "当前订单状态不允许此操作");
  }
  const previousOrder = {
    _id: order._id,
    orderNo: order.orderNo,
    status: order.status
  };
  const data = replaceWholeObjects(Object.assign({}, fields || {}, {
    status: nextStatus,
    updatedAt: db.serverDate()
  }));
  const updateResult = await db.collection(ORDERS)
    .where({ _id: order._id, openid, status: expectedStatus })
    .update({ data });
  if (updateResult.stats && updateResult.stats.updated === 0) {
    throw createBusinessError(errorCode || "INVALID_ORDER_STATUS", "订单状态已变化，请刷新后重试");
  }
  const updated = await getOrderById(order._id);
  if (!updated || updated.status !== nextStatus) {
    throw createBusinessError(errorCode || "INVALID_ORDER_STATUS", "订单状态已变化，请刷新后重试");
  }
  logStatusChange(previousOrder, nextStatus, action);
  return updated;
}

async function validateCheckout(items) {
  const response = await cloud.callFunction({
    name: "productApi",
    data: { action: "validateCheckout", items }
  });
  const result = response.result || response;
  if (!result.success) {
    throw createBusinessError(result.code || "INTERNAL_ERROR", result.message || "商品校验失败");
  }
  return result.data;
}

function toAddressSnapshot(address) {
  return {
    receiverName: address.receiverName,
    phone: address.phone,
    province: address.province,
    city: address.city,
    district: address.district,
    detailAddress: address.detailAddress,
    postalCode: address.postalCode || ""
  };
}

function toOrderItems(items) {
  return items.map((item) => ({
    productId: item.productId,
    productType: item.productType || PRODUCT_TYPE.SINGLE,
    name: item.name,
    subtitle: item.subtitle,
    coverImage: item.coverImage,
    priceFen: item.priceFen,
    quantity: item.quantity,
    subtotalFen: item.subtotalFen,
    saleMode: item.saleMode || "normal",
    saleUnit: item.saleUnit || "件",
    packageUnit: item.packageUnit || "",
    packageQuantity: Number(item.packageQuantity) || 0,
    actualQuantity: Number(item.actualQuantity) || item.quantity,
    packagePriceFen: Number(item.packagePriceFen) || 0,
    rewardConfigSnapshot: Object.assign({}, item.rewardConfig || {}),
    performanceConfigSnapshot: Object.assign({}, item.performanceConfig || {})
  }));
}

function toPackageSnapshot(checkout) {
  const item = checkout.items[0];
  if (!item || item.productType !== PRODUCT_TYPE.PACKAGE) {
    const items = checkout.items || [];
    return {
      businessType: BUSINESS_TYPE.PRODUCT_ORDER,
      // Product orders may contain multiple single items. A reward is only
      // meaningful for a single configured source item, so multi-item orders
      // retain the all-disabled default instead of selecting one arbitrarily.
      rewardConfigSnapshot: items.length === 1 ? Object.assign({}, items[0].rewardConfig || {}) : {
        directEligible: false,
        cityEligible: false,
        provinceEligible: false
      },
      performanceConfigSnapshot: {
        teamPerformanceEligible: items.every((value) => value.performanceConfig && value.performanceConfig.teamPerformanceEligible === true),
        agentUpgradeEligible: items.every((value) => value.performanceConfig && value.performanceConfig.agentUpgradeEligible === true)
      }
    };
  }
  return {
    businessType: BUSINESS_TYPE.PACKAGE_ORDER,
    productType: PRODUCT_TYPE.PACKAGE,
    productId: item.productId,
    packageCode: item.packageCode,
    packageName: item.name,
    packagePriceFen: item.priceFen,
    packageItemsSnapshot: item.packageItems,
    totalBoxes: item.totalBoxes,
    rewardConfigSnapshot: item.rewardConfig,
    performanceConfigSnapshot: item.performanceConfig,
    coverImageSnapshot: item.coverImage || ""
  };
}

async function createOrder(params) {
  const openid = getOpenid();
  const participantResult = await db.collection("users").where({ openid }).limit(1).get();
  if (participantResult.data[0] && participantResult.data[0].participantStatus === "INACTIVE") {
    throw createBusinessError("PARTICIPANT_INACTIVE", "已退出成员不能创建新的业务订单");
  }
  const clientRequestId = normalizeClientRequestId(params.clientRequestId);
  const existing = await findOrderByRequest(openid, clientRequestId);
  if (existing) {
    return { order: existing, duplicated: true };
  }

  const items = normalizeItems(params.items);
  const address = await getOwnedAddress(openid, getAddressId(params.addressId));
  const checkout = await validateCheckout(items);
  const freightFen = 0;
  const orderData = Object.assign({
    orderNo: createOrderNo(),
    openid,
    status: ORDER_STATUS.PENDING_PAYMENT,
    items: toOrderItems(checkout.items),
    totalQuantity: checkout.totalQuantity,
    goodsAmountFen: checkout.goodsAmountFen,
    freightFen,
    payAmountFen: checkout.goodsAmountFen + freightFen,
    addressSnapshot: toAddressSnapshot(address),
    clientRequestId,
    remark: String(params.remark || "").trim().slice(0, 200),
    createdAt: db.serverDate(),
    updatedAt: db.serverDate(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    paidAt: null,
    thirdPartyTransactionNoNormalized: "",
    paymentDeclaration: null,
    paymentReview: null,
    refundRequest: null,
    refundReview: null,
    refundPendingAt: null,
    refundedAt: null,
    rewardRuleVersion: null,
    rewardRuleVersionFrozenAt: null,
    rewardProcessing: null,
    umbrellaRewardProcessing: null,
    shippedAt: null,
    receivedAt: null,
    closedAt: null,
    closedReason: "",
    closedBy: "",
    shippingInfo: {
      company: "",
      trackingNo: ""
    }
  }, toPackageSnapshot(checkout));

  const transactionResult = await db.runTransaction(async (transaction) => {
    const duplicate = await transaction.collection(ORDERS)
      .where({ openid, clientRequestId })
      .limit(1)
      .get();
    if (duplicate.data.length) {
      return { order: duplicate.data[0], duplicated: true };
    }
    const result = await transaction.collection(ORDERS).add({ data: orderData });
    return {
      order: Object.assign({ _id: result._id }, orderData),
      duplicated: false
    };
  });
  return transactionResult.result || transactionResult;
}

async function listMyOrders(params) {
  const openid = getOpenid();
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 10), MAX_PAGE_SIZE);
  const status = String(params.status || "").trim();
  const query = { openid };
  if (status) {
    if (!Object.prototype.hasOwnProperty.call(ORDER_STATUS, status)) {
      throw createBusinessError("INVALID_REQUEST", "订单状态无效");
    }
    query.status = status;
  }

  const collection = db.collection(ORDERS).where(query);
  const [countResult, listResult] = await Promise.all([
    collection.count(),
    collection.orderBy("createdAt", "desc").skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const checkedOrders = await Promise.all(listResult.data.map(closeExpiredOrderIfNeeded));
  const list = status === ORDER_STATUS.PENDING_PAYMENT
    ? checkedOrders.filter((order) => order.status === ORDER_STATUS.PENDING_PAYMENT)
    : checkedOrders;
  return {
    list,
    page,
    pageSize,
    total: countResult.total,
    hasMore: page * pageSize < countResult.total
  };
}

async function getOrderDetail(params) {
  const openid = getOpenid();
  const order = await getOwnedOrder(openid, getOrderId(params.orderId));
  return { order: await closeExpiredOrderIfNeeded(order) };
}

async function getMyOrderSummary() {
  const openid = getOpenid();
  const result = await db.collection(ORDERS).aggregate()
    .match({ openid })
    .group({ _id: "$status", count: db.command.aggregate.sum(1) })
    .end();
  const counts = { all: 0, PENDING_PAYMENT: 0, PAYMENT_REVIEW: 0, PAID: 0, REFUND_REVIEW: 0, REFUND_PENDING: 0, SHIPPED: 0, RECEIVED: 0, CLOSED: 0, REFUNDED: 0 };
  (result.list || []).forEach((item) => { const count = Number(item.count) || 0; counts[item._id] = count; counts.all += count; });
  return { counts };
}

async function cancelOrder(params) {
  const openid = getOpenid();
  const order = await transitionOwnedOrder(
    openid,
    getOrderId(params.orderId),
    ORDER_STATUS.PENDING_PAYMENT,
    ORDER_STATUS.CLOSED,
    "cancelOrder",
    { closedAt: db.serverDate(), closedReason: "USER_CANCELLED", closedBy: openid },
    "ORDER_CANNOT_CANCEL"
  );
  return { order };
}

async function getPaymentInfo(params) {
  const openid = getOpenid();
  const order = await closeExpiredOrderIfNeeded(await getOwnedOrder(openid, getOrderId(params.orderId)));
  if (![ORDER_STATUS.PENDING_PAYMENT, ORDER_STATUS.PAYMENT_REVIEW].includes(order.status)) {
    throw createBusinessError("ORDER_CANNOT_PAY", "当前订单不支持付款申报");
  }
  return {
    order,
    paymentConfig: await getThirdPartyPaymentConfig()
  };
}

async function submitPaymentDeclaration(params) {
  const openid = getOpenid();
  const orderId = getOrderId(params.orderId);
  let order = await closeExpiredOrderIfNeeded(await getOwnedOrder(openid, orderId));
  if (order.status === ORDER_STATUS.PAYMENT_REVIEW) {
    return { order, alreadySubmitted: true };
  }
  const paymentConfig = await getThirdPartyPaymentConfig();
  if (!paymentConfig.qrCodeImage) {
    throw createBusinessError("PAYMENT_CONFIG_UNAVAILABLE", "暂未配置第三方收款二维码");
  }
  const declaration = normalizePaymentDeclaration(params);
  order = await transitionOwnedOrder(
    openid,
    orderId,
    ORDER_STATUS.PENDING_PAYMENT,
    ORDER_STATUS.PAYMENT_REVIEW,
    "submitPaymentDeclaration",
    {
      paymentDeclaration: Object.assign({}, declaration, {
        declaredAt: db.serverDate(),
        orderNo: order.orderNo,
        amountFen: Number(order.payAmountFen) || 0
      }),
      paymentReview: { status: "PENDING", message: "等待运营人员核对第三方到账" }
    },
    "ORDER_CANNOT_DECLARE_PAYMENT"
  );
  return { order, alreadySubmitted: false };
}

async function submitPaymentDeclarationSafely(params) {
  const openid = getOpenid();
  const orderId = getOrderId(params.orderId);
  const order = await closeExpiredOrderIfNeeded(await getOwnedOrder(openid, orderId));
  if (order.status === ORDER_STATUS.PAYMENT_REVIEW) return { order, alreadySubmitted: true };
  const paymentConfig = await getThirdPartyPaymentConfig();
  if (!paymentConfig.qrCodeImage) throw createBusinessError("PAYMENT_CONFIG_UNAVAILABLE", "暂未配置第三方收款二维码");
  const declaration = normalizePaymentDeclaration(params);
  await db.runTransaction(async (transaction) => {
    const current = await getTransactionOwnedOrder(transaction, openid, orderId);
    if (current.status !== ORDER_STATUS.PENDING_PAYMENT || !canTransition(current.status, ORDER_STATUS.PAYMENT_REVIEW)) {
      throw createBusinessError("ORDER_CANNOT_DECLARE_PAYMENT", "当前订单不允许提交付款申报");
    }
    const claim = await claimTransactionNo(transaction, db, { transactionNo: declaration.thirdPartyTransactionNo, orderId: current._id, orderNo: current.orderNo });
    await transaction.collection(ORDERS).doc(current._id).update({ data: {
      status: ORDER_STATUS.PAYMENT_REVIEW,
      thirdPartyTransactionNoNormalized: claim.normalized,
      paymentDeclaration: db.command.set(Object.assign({}, declaration, { thirdPartyTransactionNoNormalized: claim.normalized, declaredAt: db.serverDate(), orderNo: current.orderNo, amountFen: Number(current.payAmountFen) || 0 })),
      paymentReview: db.command.set({ status: "PENDING", message: "等待运营人员核对第三方到账" }),
      updatedAt: db.serverDate()
    } });
  });
  return { order: await getOwnedOrder(openid, orderId), alreadySubmitted: false };
}

async function requestRefund(params) {
  const openid = getOpenid();
  const orderId = getOrderId(params.orderId);
  let order = await getOwnedOrder(openid, orderId);
  if (order.status === ORDER_STATUS.REFUND_REVIEW) {
    return { order, alreadyRequested: true };
  }
  const refundRequest = normalizeRefundRequest(params, order);
  order = await transitionOwnedOrder(
    openid,
    orderId,
    ORDER_STATUS.PAID,
    ORDER_STATUS.REFUND_REVIEW,
    "requestRefund",
    {
      refundRequest: Object.assign({}, refundRequest, { requestedAt: db.serverDate() }),
      refundReview: { status: "PENDING", message: "等待运营人员审核" }
    },
    "ORDER_CANNOT_REQUEST_REFUND"
  );
  return { order, alreadyRequested: false };
}

async function confirmReceipt(params) {
  const openid = getOpenid();
  let order = await transitionOwnedOrder(
    openid,
    getOrderId(params.orderId),
    ORDER_STATUS.SHIPPED,
    ORDER_STATUS.RECEIVED,
    "confirmReceipt",
    { receivedAt: db.serverDate() },
    "ORDER_CANNOT_RECEIVE"
  );
  try {
    const processing = await processOrderRewards({ db, orderId: order._id, performanceAlreadyRecorded: true });
    order = processing.order || order;
    console.log("[order-reward-processing]", JSON.stringify({ orderId: order._id, status: processing.inProgress ? "PROCESSING" : "COMPLETED", created: processing.rewards.created.length, existing: processing.rewards.existing.length }));
  } catch (error) {
    console.error("[order-reward-processing] failed", { orderId: order._id, code: error && (error.code || error.message) });
    order = await getOwnedOrder(openid, order._id);
  }
  const rewardProcessingStatus = String(order.rewardProcessing && order.rewardProcessing.status || "PENDING");
  return {
    order,
    receiptCompleted: true,
    rewardProcessingStatus,
    rewardProcessingIncomplete: rewardProcessingStatus !== "COMPLETED"
  };
}

async function getMyAgentInfo() {
  const openid = getOpenid();
  const userResult = await db.collection("users").where({ openid }).limit(1).get();
  const user = userResult.data[0];
  if (!user) throw createBusinessError("USER_NOT_FOUND", "用户资料不存在");
  const periodKey = getPeriodKey(new Date());
  const [profileResult, quarterlyResult, rules] = await Promise.all([
    db.collection(AGENT_PROFILES).where({ userId: user._id }).limit(1).get(),
    db.collection(QUARTERLY_PERFORMANCE).where({ userId: user._id, periodKey }).limit(1).get(),
    getQualificationRules(db)
  ]);
  const profile = profileResult.data[0] || {
    identityLevel: AGENT_LEVEL.MEMBER,
    settlementLevel: AGENT_LEVEL.MEMBER,
    cumulativePersonalPerformanceFen: 0,
    cumulativeDownlinePerformanceFen: 0,
    cumulativeDirectValidOrderCount: 0,
    cumulativeUpgradeDirectValidOrderCount: 0,
    cumulativeUpgradeQualifiedDirectMemberCount: 0,
    directCityAgentCount: 0
  };
  const quarterly = quarterlyResult.data[0] || { periodKey, personalPerformanceFen: 0, downlinePerformanceFen: 0, teamPerformanceFen: 0, directValidOrderCount: 0, settlementLevel: AGENT_LEVEL.MEMBER };
  return { profile, quarterly, rules };
}

exports.main = async (event = {}) => {
  try {
    const params = getParams(event);
    if (params.action !== "confirmReceipt") return failure("INVALID_REQUEST", "仅支持旧单收货");
    let data;
    switch (params.action) {
      case "createOrder":
        data = await createOrder(params);
        break;
      case "listMyOrders":
        data = await listMyOrders(params);
        break;
      case "getOrderDetail":
        data = await getOrderDetail(params);
        break;
      case "getMyOrderSummary":
        data = await getMyOrderSummary();
        break;
      case "cancelOrder":
        data = await cancelOrder(params);
        break;
      case "getPaymentInfo":
        data = await getPaymentInfo(params);
        break;
      case "submitPaymentDeclaration":
        data = await submitPaymentDeclarationSafely(params);
        break;
      case "requestRefund":
        data = await requestRefund(params);
        break;
      case "confirmReceipt":
        data = await confirmReceipt(params);
        break;
      case "getMyAgentInfo":
        data = await getMyAgentInfo();
        break;
      default:
        return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) {
      return failure(error.code, error.message);
    }
    console.error("orderApi failed", error);
    return failure("INTERNAL_ERROR", "订单服务暂不可用，请稍后重试");
  }
};
