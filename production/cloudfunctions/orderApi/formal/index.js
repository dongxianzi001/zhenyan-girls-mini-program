const { isTestRuntime } = require("./_shared/test-runtime");
const { isFormalOrderRuntime, isFormalOrder, formalCloudFile, matchesFundDomain } = require("./_shared/v3-formal-order-runtime");
const { assertFormalReceiptReady } = require("./_shared/v3-formal-receipt-fence");
const { createHash } = require("crypto");
const cloud = require("wx-server-sdk");
const { resolveWechatOpenId } = require("./_shared/wechat-identity");
const { ORDER_STATUS, canTransition } = require("./constants");
const { AGENT_LEVEL, PERFORMANCE_TRANSACTION_MAX_ATTEMPTS, getQualificationRules, getPeriodKey, recordPerformanceIfNeeded } = require("./_shared/performance");
const { BUSINESS_TYPE, PRODUCT_TYPE } = require("./_shared/product-model");
const { normalizeRewardProcessing, processOrderRewards } = require("./_shared/order-reward-processing");
const { getRewardRules, resolveRewardRuleVersion } = require("./_shared/reward-rule-version");
const { claimTransactionNo, normalizeThirdPartyTransactionNo } = require("./_shared/payment-transaction");
const { runTransactionWithRetry } = require("./_shared/transaction-retry");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./_shared/v3-known-package");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const ORDERS = "orders";
const ADDRESSES = "addresses";
const AGENT_PROFILES = "agentProfiles";
const QUARTERLY_PERFORMANCE = "quarterlyPerformance";
const SETTINGS = "systemSettings";
const MAX_PAGE_SIZE = 50;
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

function acceptsOrderFund(order, formal) {
  return formal ? isFormalOrder(order) : order.fundDomain !== "FORMAL" && order.isTestData !== false;
}

function assertV3OrderWritable(order, formal = false) {
  if (!order || order.economicDomain !== "V3") throw createBusinessError("HISTORICAL_ORDER_READ_ONLY", "历史订单仅供查询，请联系商家处理");
  if (!acceptsOrderFund(order, formal)) throw createBusinessError("V3_ORDER_DOMAIN_MISMATCH", "订单资金域不匹配");
}

function canUseLegacyReceipt(order, formal) {
  if (!formal || order.economicDomain === "V3" || order.isTestData === true
    || ["FORMAL", "TEST_SIMULATION"].includes(order.fundDomain)) return false;
  const inFlightIds = String(process.env.V3_LEGACY_SHIPPED_ORDER_IDS || "").split(",").map((id) => id.trim());
  if (!inFlightIds.includes(order._id)) return false;
  try {
    require.resolve("./legacy-order-api/index.js");
    return true;
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    return false;
  }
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
  if (!/^TEST_TX_\S+$/.test(normalizedTransactionNo)) {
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
  const quantities = Object.create(null);
  items.forEach((item) => {
    const productId = String(item && item.productId || "").trim();
    const quantity = Number(item && item.quantity);
    if (!productId || !Number.isSafeInteger(quantity) || quantity < 1) {
      throw createBusinessError("INVALID_QUANTITY", "商品数量无效");
    }
    quantities[productId] = (quantities[productId] || 0) + quantity;
    if (!Number.isSafeInteger(quantities[productId])) throw createBusinessError("INVALID_QUANTITY", "商品数量无效");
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

async function assertOrderRequestMatches(order, params, openid) {
  if (params.expectedGoodsAmountFen !== undefined && order.goodsAmountFen !== params.expectedGoodsAmountFen) {
    throw createBusinessError("ORDER_REQUEST_MISMATCH", "已有订单金额不同，请前往订单列表核对");
  }
  if (typeof order.checkoutAddressId !== "string" || !order.checkoutAddressId) {
    throw createBusinessError("ORDER_RETRY_REVIEW_REQUIRED", "已有订单的地址无法核对，请前往订单列表查看");
  }
  const requested = normalizeItems(params.items);
  const actual = normalizeItems(order.items);
  const actualQuantities = new Map(actual.map((item) => [item.productId, item.quantity]));
  if (getAddressId(params.addressId) !== order.checkoutAddressId || requested.length !== actual.length
    || requested.some((item) => actualQuantities.get(item.productId) !== item.quantity)
    || String(params.remark || "").trim().slice(0, 200) !== String(order.remark || "")) {
    throw createBusinessError("ORDER_REQUEST_MISMATCH", "下单信息与已有订单不一致，请前往订单列表核对");
  }
  const address = await getOwnedAddress(openid, order.checkoutAddressId);
  const currentAddress = toAddressSnapshot(address);
  if (!order.addressSnapshot || Object.keys(currentAddress).some((key) => currentAddress[key] !== order.addressSnapshot[key])) {
    throw createBusinessError("ORDER_REQUEST_MISMATCH", "收货地址已变化，请前往订单列表核对");
  }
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

function normalizePaymentDeclaration(params, formal = false, orderId = "") {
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
  if (formal) {
    if (thirdPartyTransactionNo.startsWith("TEST_TX_")) throw createBusinessError("INVALID_THIRD_PARTY_TRANSACTION", "正式付款申报需要实际交易单号");
    if (proofImage) {
      const path = proofImage.slice(proofImage.indexOf("/", "cloud://".length));
      const prefix = `/payment-proofs/${orderId}/`;
      if (!formalCloudFile(proofImage) || !path.startsWith(prefix)
        || !/^[a-z0-9][a-z0-9_-]*\.[a-z0-9]+$/i.test(path.slice(prefix.length))) {
        throw createBusinessError("INVALID_PAYMENT_PROOF", "请重新上传当前订单的付款凭证");
      }
    }
  } else {
    assertTestTransactionNo(thirdPartyTransactionNo);
  }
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

async function getFormalPaymentConfig(source = db) {
  const result = await source.collection(SETTINGS).where({ key: "v3FormalThirdPartyPayment" }).limit(2).get();
  const row = result.data[0];
  if (result.data.length !== 1 || row.domain !== "V3" || !matchesFundDomain(row, true) || row.enabled !== true
    || !formalCloudFile(row.value?.qrCodeImage)) {
    throw createBusinessError("PAYMENT_CONFIG_UNAVAILABLE", "正式收款配置暂不可用，请联系客服");
  }
  return { testOnly: false, fundDomain: "FORMAL", qrCodeImage: row.value.qrCodeImage,
    instructions: typeof row.value.instructions === "string" ? row.value.instructions.slice(0, 300) : "" };
}

async function getFormalPaymentInfo() {
  const config = await getFormalPaymentConfig();
  try {
    await assertFormalReceiptReady(db, new Date());
  } catch (error) {
    if (["V3_FORMAL_DIRECT_WEEK_NOT_FENCED", "V3_FORMAL_RECEIPT_FENCE_CLOSED", "V3_FORMAL_RECEIPT_FENCE_INVALID", "V3_FORMAL_MONTH_CONTROL_NOT_READY",
      "V3_RECEIPT_WEEK_INVALID"].includes(error.code)) {
      throw createBusinessError("FORMAL_ORDER_NOT_READY", "商城暂未开放付款，请稍后再试或联系商家");
    }
    throw error;
  }
  return config;
}

function isExpiredPendingOrder(order) {
  if (!order || order.status !== ORDER_STATUS.PENDING_PAYMENT || !order.expiresAt) {
    return false;
  }
  const expiresAt = order.expiresAt instanceof Date
    ? order.expiresAt.getTime()
    : new Date(order.expiresAt).getTime();
  return !Number.isNaN(expiresAt) && Date.now() > expiresAt;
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

async function closeExpiredOrderIfNeeded(order, formal = false) {
  if (!order || order.economicDomain !== "V3" || !acceptsOrderFund(order, formal) || !isExpiredPendingOrder(order)) {
    return order;
  }
  const previousOrder = {
    _id: order._id,
    orderNo: order.orderNo,
    status: order.status
  };
  const updateResult = await db.collection(ORDERS)
    .where({ _id: order._id, economicDomain: "V3", status: ORDER_STATUS.PENDING_PAYMENT })
    .update({
      data: {
        status: ORDER_STATUS.CLOSED,
        closedAt: db.serverDate(),
        updatedAt: db.serverDate()
      }
    });
  const updated = await getOrderById(order._id);
  if (updateResult.stats && updateResult.stats.updated > 0 && updated && updated.status === ORDER_STATUS.CLOSED) {
    logStatusChange(previousOrder, ORDER_STATUS.CLOSED, "expireOrder");
  }
  return updated || order;
}

async function transitionOwnedOrder(openid, orderId, expectedStatus, nextStatus, action, fields, errorCode, formal = false) {
  if (nextStatus === ORDER_STATUS.RECEIVED) {
    const [rules, qualificationRules] = await Promise.all([getRewardRules(db), getQualificationRules(db)]);
    const receivedAt = new Date();
    await runTransactionWithRetry(db, async (transaction) => {
      const current = await getTransactionOwnedOrder(transaction, openid, orderId);
      assertV3OrderWritable(current);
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
  assertV3OrderWritable(order, formal);
  order = await closeExpiredOrderIfNeeded(order, formal);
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
    .where({ _id: order._id, openid, economicDomain: "V3", status: expectedStatus })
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

async function validateCheckout(items, formal) {
  const response = await cloud.callFunction({
    name: "productApi",
    // Inter-function calls do not inherit the client's V3 dispatch marker.
    data: { action: "validateCheckout", items, ...(formal ? { zhenyanClientVersion: 3 } : {}) }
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

async function createOrder(params, formal = false) {
  const openid = getOpenid();
  const participantResult = await db.collection("users").where({ openid }).limit(2).get();
  if (participantResult.data.length !== 1) throw createBusinessError("USER_IDENTITY_AMBIGUOUS", "当前用户身份不可唯一确认");
  const participant = participantResult.data[0];
  if (participant.status !== "active") {
    throw createBusinessError("PARTICIPANT_INACTIVE", "当前账号不能创建新的业务订单");
  }
  const clientRequestId = normalizeClientRequestId(params.clientRequestId);
  const hasExpectedAmount = params.expectedGoodsAmountFen !== undefined;
  if (hasExpectedAmount && (!Number.isSafeInteger(params.expectedGoodsAmountFen) || params.expectedGoodsAmountFen <= 0)) {
    throw createBusinessError("INVALID_CHECKOUT_AMOUNT", "订单金额异常，请重新下单");
  }
  const existing = await findOrderByRequest(openid, clientRequestId);
  if (existing) {
    if (existing.economicDomain !== "V3" || !acceptsOrderFund(existing, formal)
      || existing.buyerMemberId !== `V3_MEMBER:${participant._id}` || existing.buyerUserId !== participant._id) {
      throw createBusinessError("V3_ORDER_DOMAIN_MISMATCH", "请求标识已用于其他经济域订单，请重新下单");
    }
    await assertOrderRequestMatches(existing, params, openid);
    return { order: existing, duplicated: true };
  }

  if (formal) await getFormalPaymentInfo();
  const items = normalizeItems(params.items);
  const address = await getOwnedAddress(openid, getAddressId(params.addressId));
  const checkout = await validateCheckout(items, formal);
  if (!Array.isArray(checkout.items) || !checkout.items.length
    || checkout.items.some((item) => item.productType !== PRODUCT_TYPE.PACKAGE)) {
    throw createBusinessError("V3_PACKAGE_ONLY", "V3仅支持套餐销售，普通单品已停止新销售");
  }
  if (checkout.items.length !== 1) {
    throw createBusinessError("V3_MIXED_PACKAGE_NOT_READY", "暂不支持不同套餐合并下单，请分别购买");
  }
  let verifiedAmountFen = 0;
  let verifiedQuantity = 0;
  const requestedItems = new Map(items.map((item) => [item.productId, item.quantity]));
  for (const item of checkout.items) {
    if (!requestedItems.has(item.productId) || requestedItems.get(item.productId) !== item.quantity) {
      throw createBusinessError("INVALID_CHECKOUT_ITEMS", "商品结算明细异常，请重新下单");
    }
    requestedItems.delete(item.productId);
    if (!Number.isSafeInteger(item.priceFen) || item.priceFen <= 0
      || !Number.isSafeInteger(item.quantity) || item.quantity <= 0
      || !Number.isSafeInteger(item.subtotalFen) || item.subtotalFen !== item.priceFen * item.quantity) {
      throw createBusinessError("INVALID_CHECKOUT_AMOUNT", "商品金额异常，请重新下单");
    }
    verifiedAmountFen += item.subtotalFen;
    verifiedQuantity += item.quantity;
  }
  if (requestedItems.size || !Number.isSafeInteger(verifiedAmountFen) || !Number.isSafeInteger(verifiedQuantity)
    || checkout.goodsAmountFen !== verifiedAmountFen || checkout.totalQuantity !== verifiedQuantity) {
    throw createBusinessError("INVALID_CHECKOUT_AMOUNT", "订单金额异常，请重新下单");
  }
  if (hasExpectedAmount && params.expectedGoodsAmountFen !== verifiedAmountFen) {
    throw createBusinessError("ORDER_PRICE_CHANGED", "商品价格已变化，请重新确认订单");
  }
  const product = checkout.items[0];
  const eligibleRecruit = product.packageCode === "PRINCIPAL" || product.packageCode === "PARTNER";
  const evidence = { packageCode: product.packageCode, amountFen: verifiedAmountFen,
    rewardConfigSnapshot: product.rewardConfig, performanceConfigSnapshot: product.performanceConfig };
  const known = isKnownPackageOrder({ packageCode: product.packageCode, items: checkout.items }, evidence);
  const configured = !known && isConfiguredPackageOrder({ packagePolicyVersion: "V3_CONFIGURED_PACKAGE_1",
    packageCode: product.packageCode, items: toOrderItems(checkout.items), rewardConfigSnapshot: product.rewardConfig,
    performanceConfigSnapshot: product.performanceConfig }, evidence);
  if ((!known && !configured) || (known && (!product.performanceConfig || product.performanceConfig.agentUpgradeEligible !== true
    || product.performanceConfig.teamPerformanceEligible !== true || product.performanceConfig.directRecruitEligible !== eligibleRecruit
    || !product.rewardConfig || product.rewardConfig.directEligible !== true))) {
    throw createBusinessError("V3_PACKAGE_CONFIGURATION_NOT_READY", "套餐金额或计奖配置暂不可用，请联系客服");
  }
  const freightFen = 0;
  // Give concurrent attempts the same primary key even before the compound index is installed.
  const orderId = createHash("sha256").update(JSON.stringify(["V3_ORDER", openid, clientRequestId])).digest("hex").slice(0, 32);
  const orderData = Object.assign({
    _id: orderId,
    orderNo: createOrderNo(),
    openid,
    status: ORDER_STATUS.PENDING_PAYMENT,
    items: toOrderItems(checkout.items),
    totalQuantity: checkout.totalQuantity,
    goodsAmountFen: checkout.goodsAmountFen,
    freightFen,
    payAmountFen: checkout.goodsAmountFen + freightFen,
    addressSnapshot: toAddressSnapshot(address),
    checkoutAddressId: address._id,
    clientRequestId,
    remark: String(params.remark || "").trim().slice(0, 200),
    createdAt: db.serverDate(),
    updatedAt: db.serverDate(),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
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
    shippingInfo: {
      company: "",
      trackingNo: ""
    }
  }, toPackageSnapshot(checkout));
  if (configured) orderData.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";

  const createInTransaction = async (transaction) => {
    const users = await transaction.collection("users").where({ openid }).limit(2).get();
    if (users.data.length !== 1) throw createBusinessError("USER_IDENTITY_AMBIGUOUS", "当前用户身份不可唯一确认");
    const user = users.data[0];
    if (user.status !== "active") throw createBusinessError("PARTICIPANT_INACTIVE", "当前账号不可创建订单");
    const memberId = `V3_MEMBER:${user._id}`;
    const [members, identities] = await Promise.all([
      transaction.collection("v3EconomicMembers").where({ _id: memberId }).limit(1).get(),
      transaction.collection("v3InitialMemberIdentities").where({ _id: `INITIAL_MEMBER:${user._id}` }).limit(1).get()
    ]);
    const member = members.data[0];
    const identity = identities.data[0];
    if (!matchesFundDomain(member, formal) || !matchesFundDomain(identity, formal)
      || (formal && (user.isTestData === true || user.fundDomain === "TEST_SIMULATION"))
      || member.domain !== "V3" || member.userId !== user._id
      || identity.domain !== "V3" || identity.userId !== user._id || identity.memberId !== memberId
      || identity.type !== "INITIAL_MEMBER" || identity.level !== "MEMBER" || !identity.effectiveAt || !identity.createdAt) {
      throw createBusinessError("V3_MEMBER_NOT_READY", "请先完成V3会员初始化");
    }
    const duplicate = await transaction.collection(ORDERS)
      .where({ openid, clientRequestId })
      .limit(1)
      .get();
    if (duplicate.data.length) {
      if (duplicate.data[0].economicDomain !== "V3" || !acceptsOrderFund(duplicate.data[0], formal)
        || duplicate.data[0].buyerMemberId !== memberId || duplicate.data[0].buyerUserId !== user._id) {
        throw createBusinessError("V3_ORDER_DOMAIN_MISMATCH", "请求标识已用于其他经济域订单");
      }
      await assertOrderRequestMatches(duplicate.data[0], params, openid);
      return { order: duplicate.data[0], duplicated: true };
    }
    orderData.economicDomain = "V3";
    if (formal) {
      // Checkout validation happens before the transaction and may overlap a payment pause.
      await getFormalPaymentConfig(transaction);
      Object.assign(orderData, { fundDomain: "FORMAL", isTestData: false });
    }
    orderData.businessBaseline = "V3-BUSINESS-BASELINE-20261031-REV2";
    orderData.buyerMemberId = memberId;
    orderData.buyerUserId = user._id;
    const result = await transaction.collection(ORDERS).add({ data: orderData });
    return {
      order: Object.assign({ _id: result._id }, orderData),
      duplicated: false
    };
  };
  let transactionResult;
  try {
    transactionResult = await runTransactionWithRetry(db, createInTransaction, { step: "v3-create-order" });
  } catch (error) {
    // A primary or request key conflict can occur after both reads see no order.
    // Only reuse the same user's V3 order.
    const details = String(error && (error.message || error.errMsg || error.code) || "");
    if (!/duplicate|E11000/i.test(details)) throw error;
    const concurrent = await findOrderByRequest(openid, clientRequestId);
    if (!concurrent) throw error;
    if (concurrent.economicDomain !== "V3" || !acceptsOrderFund(concurrent, formal)
      || concurrent.buyerMemberId !== `V3_MEMBER:${participant._id}` || concurrent.buyerUserId !== participant._id) {
      throw createBusinessError("V3_ORDER_DOMAIN_MISMATCH", "请求标识已用于其他经济域订单，请重新下单");
    }
    await assertOrderRequestMatches(concurrent, params, openid);
    return { order: concurrent, duplicated: true };
  }
  return transactionResult.result || transactionResult;
}

function memberOrderQuery(query, formal, historyOnly = false) {
  if (!formal) return query;
  if (historyOnly) {
    return { ...query, economicDomain: db.command.nin(["V3"]), fundDomain: db.command.nin(["FORMAL", "TEST_SIMULATION"]),
      isTestData: db.command.nin([true]) };
  }
  return { ...query, economicDomain: "V3", fundDomain: "FORMAL", isTestData: false };
}

async function listMyOrders(params, formal = false) {
  const openid = getOpenid();
  const historyOnly = params.historyOnly === true;
  if (historyOnly && !formal) throw createBusinessError("INVALID_REQUEST", "当前环境未开放历史订单入口");
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 10), MAX_PAGE_SIZE);
  const status = String(params.status || "").trim();
  const query = { openid };
  if (status) {
    if (status !== "REFUND" && !Object.prototype.hasOwnProperty.call(ORDER_STATUS, status)) {
      throw createBusinessError("INVALID_REQUEST", "订单状态无效");
    }
    query.status = status === "REFUND"
      ? db.command.in([ORDER_STATUS.REFUND_REVIEW, ORDER_STATUS.REFUND_PENDING, ORDER_STATUS.REFUNDING, ORDER_STATUS.REFUNDED])
      : status;
  }

  const collection = db.collection(ORDERS).where(memberOrderQuery(query, formal, historyOnly));
  if (!historyOnly && status === ORDER_STATUS.PENDING_PAYMENT) {
    // Expiring orders removes them from this query. Re-read the same page so
    // its remaining slots are filled before the client advances the offset.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const result = await collection.orderBy("createdAt", "desc").skip((page - 1) * pageSize).limit(pageSize).get();
      const checked = await Promise.all(result.data.map((order) => closeExpiredOrderIfNeeded(order, formal)));
      if (checked.every((order) => order && order.status === ORDER_STATUS.PENDING_PAYMENT
        && (order.economicDomain !== "V3" || !acceptsOrderFund(order, formal) || !isExpiredPendingOrder(order)))) {
        const count = await collection.count();
        return { list: checked, page, pageSize, total: count.total, hasMore: page * pageSize < count.total };
      }
    }
    throw createBusinessError("ORDER_LIST_REFRESH_REQUIRED", "订单状态正在更新，请重试");
  }
  const sorted = collection.orderBy("createdAt", "desc");
  const ordered = historyOnly || status === "REFUND" ? sorted.orderBy("_id", "desc") : sorted;
  const [countResult, listResult] = await Promise.all([
    collection.count(),
    ordered.skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const list = historyOnly ? listResult.data
    : await Promise.all(listResult.data.map((order) => closeExpiredOrderIfNeeded(order, formal)));
  return {
    list,
    page,
    pageSize,
    total: countResult.total,
    hasMore: page * pageSize < countResult.total,
    ...(historyOnly ? { historyOnly: true } : {})
  };
}

async function getOrderDetail(params, formal = false) {
  const openid = getOpenid();
  const order = await getOwnedOrder(openid, getOrderId(params.orderId));
  if (formal && !isFormalOrder(order) && (order.economicDomain === "V3"
    || order.isTestData === true || ["FORMAL", "TEST_SIMULATION"].includes(order.fundDomain))) {
    throw createBusinessError("ORDER_NOT_FOUND", "订单不存在");
  }
  const current = await closeExpiredOrderIfNeeded(order, formal);
  // Compute this allowance server-side, independently of stored order fields.
  const detail = { ...current };
  delete detail.legacyReceiptAvailable;
  if (current.status === ORDER_STATUS.SHIPPED && canUseLegacyReceipt(current, formal)) detail.legacyReceiptAvailable = true;
  return { order: detail };
}

// A lookup never creates or closes an order; a missing result does not prove
// that an in-flight creation has finished or failed.
async function findMyOrderByRequest(params, formal = false) {
  const openid = getOpenid();
  const users = await db.collection("users").where({ openid }).limit(2).get();
  if (users.data.length !== 1) throw createBusinessError("USER_IDENTITY_AMBIGUOUS", "当前用户身份不可唯一确认");
  const order = await findOrderByRequest(openid, normalizeClientRequestId(params.clientRequestId));
  if (!order) return { orderId: "" };
  const userId = users.data[0]._id;
  if (order.economicDomain !== "V3" || !acceptsOrderFund(order, formal)
    || order.buyerUserId !== userId || order.buyerMemberId !== `V3_MEMBER:${userId}`) {
    throw createBusinessError("V3_ORDER_DOMAIN_MISMATCH", "订单归属异常，请联系客服");
  }
  return { orderId: order._id };
}

async function getMyOrderSummary(formal = false) {
  const openid = getOpenid();
  const result = await db.collection(ORDERS).aggregate()
    .match(memberOrderQuery({ openid }, formal))
    .group({ _id: "$status", count: db.command.aggregate.sum(1) })
    .end();
  const counts = { all: 0, PENDING_PAYMENT: 0, PAYMENT_REVIEW: 0, PAID: 0, REFUND_REVIEW: 0, REFUND_PENDING: 0, REFUNDING: 0, SHIPPED: 0, RECEIVED: 0, CLOSED: 0, REFUNDED: 0 };
  for (const item of result.list || []) {
    const count = Number(item.count) || 0;
    if (item._id !== "all" && Object.prototype.hasOwnProperty.call(counts, item._id)) counts[item._id] = count;
    counts.all += count;
  }
  counts.REFUND = counts.REFUND_REVIEW + counts.REFUND_PENDING + counts.REFUNDING + counts.REFUNDED;
  return { counts, ...(formal ? { formalOrderSummary: true } : {}) };
}

async function cancelOrder(params, formal = false) {
  const openid = getOpenid();
  const order = await transitionOwnedOrder(
    openid,
    getOrderId(params.orderId),
    ORDER_STATUS.PENDING_PAYMENT,
    ORDER_STATUS.CLOSED,
    "cancelOrder",
    { closedAt: db.serverDate() },
    "ORDER_CANNOT_CANCEL",
    formal
  );
  return { order };
}

async function getPaymentInfo(params, formal = false) {
  const openid = getOpenid();
  const order = await closeExpiredOrderIfNeeded(await getOwnedOrder(openid, getOrderId(params.orderId)), formal);
  assertV3OrderWritable(order, formal);
  if (![ORDER_STATUS.PENDING_PAYMENT, ORDER_STATUS.PAYMENT_REVIEW].includes(order.status)) {
    throw createBusinessError("ORDER_CANNOT_PAY", "当前订单不支持付款申报");
  }
  if (!formal) return { order, paymentConfig: { testOnly: true } };
  const declarationOnly = { testOnly: false, fundDomain: "FORMAL", declarationOnly: true };
  if (order.status === ORDER_STATUS.PAYMENT_REVIEW) return { order, paymentConfig: declarationOnly };
  try {
    return { order, paymentConfig: await getFormalPaymentInfo() };
  } catch (error) {
    if (!["PAYMENT_CONFIG_UNAVAILABLE", "FORMAL_ORDER_NOT_READY"].includes(error.code)) throw error;
    // An existing order may already have been paid while the storefront is paused.
    return { order, paymentConfig: declarationOnly };
  }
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

async function submitPaymentDeclarationSafely(params, formal = false) {
  const openid = getOpenid();
  const orderId = getOrderId(params.orderId);
  const order = await closeExpiredOrderIfNeeded(await getOwnedOrder(openid, orderId), formal);
  assertV3OrderWritable(order, formal);
  const declaration = normalizePaymentDeclaration(params, formal, orderId);
  function verifyRepeated(current) {
    const previous = current.paymentDeclaration || {};
    const oldTime = previous.paymentTime instanceof Date ? previous.paymentTime.getTime() : new Date(previous.paymentTime).getTime();
    if (current.thirdPartyTransactionNoNormalized !== declaration.thirdPartyTransactionNo
      || previous.payerName !== declaration.payerName || previous.proofImage !== declaration.proofImage
      || !Number.isFinite(oldTime) || oldTime !== declaration.paymentTime.getTime()) {
      throw createBusinessError("PAYMENT_DECLARATION_ALREADY_EXISTS", "订单已有付款申报，请在订单详情核对");
    }
  }
  if (order.status === ORDER_STATUS.PAYMENT_REVIEW) { verifyRepeated(order); return { order, alreadySubmitted: true }; }
  const applyDeclaration = async (transaction) => {
    const current = await getTransactionOwnedOrder(transaction, openid, orderId);
    assertV3OrderWritable(current, formal);
    if (current.status === ORDER_STATUS.PAYMENT_REVIEW) { verifyRepeated(current); return { alreadySubmitted: true }; }
    if (current.status !== ORDER_STATUS.PENDING_PAYMENT || !canTransition(current.status, ORDER_STATUS.PAYMENT_REVIEW)) {
      throw createBusinessError("ORDER_CANNOT_DECLARE_PAYMENT", "当前订单不允许提交付款申报");
    }
    if (formal && isExpiredPendingOrder(current)) throw createBusinessError("ORDER_CANNOT_DECLARE_PAYMENT", "付款时间已结束，请联系商家");
    const claim = await claimTransactionNo(transaction, db, { transactionNo: declaration.thirdPartyTransactionNo, orderId: current._id, orderNo: current.orderNo, formal });
    const updated = await transaction.collection(ORDERS).doc(current._id).update({ data: {
      status: ORDER_STATUS.PAYMENT_REVIEW,
      thirdPartyTransactionNoNormalized: claim.normalized,
      paymentDeclaration: db.command.set(Object.assign({}, declaration, { thirdPartyTransactionNoNormalized: claim.normalized, declaredAt: new Date(), orderNo: current.orderNo, amountFen: Number(current.payAmountFen) || 0 })),
      paymentReview: db.command.set({ status: "PENDING", message: "等待运营人员核对第三方到账" }),
      updatedAt: db.serverDate()
    } });
    if (updated?.stats && updated.stats.updated !== 1) throw createBusinessError("ORDER_CANNOT_DECLARE_PAYMENT", "付款申报失败，请重试");
    return { alreadySubmitted: false };
  };
  let result;
  try { result = await runTransactionWithRetry(db, applyDeclaration, { step: "payment-declaration" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg || error.code) || ""))) throw error;
    result = await runTransactionWithRetry(db, applyDeclaration, { step: "payment-declaration-recheck" });
  }
  const outcome = result.result || result;
  return { order: await getOwnedOrder(openid, orderId), alreadySubmitted: outcome.alreadySubmitted };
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

async function confirmReceipt(params, context, formal = false) {
  const openid = getOpenid();
  const orderId = getOrderId(params.orderId);
  const current = await getOwnedOrder(openid, orderId);
  if (current.status === ORDER_STATUS.SHIPPED && canUseLegacyReceipt(current, formal)) {
    const legacy = require("./legacy-order-api/index.js");
    const result = await legacy.main({ action: "confirmReceipt", orderId });
    if (!result.success) throw createBusinessError(result.code, result.message);
    return result.data;
  }
  assertV3OrderWritable(current, formal);
  if (![ORDER_STATUS.SHIPPED, ORDER_STATUS.RECEIVED].includes(current.status)) {
    throw createBusinessError("ORDER_CANNOT_RECEIVE", "当前订单状态不允许确认收货");
  }
  try {
    const { autoReceiveV3Order } = require("./_shared/v3-auto-receipt");
    await autoReceiveV3Order({ db, orderId, runtimeContext: context, formal, actor: { type: "MEMBER", id: openid } });
  } catch (error) {
    if (error.code === "V3_RECEIPT_FORBIDDEN") throw createBusinessError("ORDER_FORBIDDEN", "无权操作该订单");
    if (error.code === "V3_RECEIPT_ORDER_INVALID") throw createBusinessError("ORDER_CANNOT_RECEIVE", "订单状态已变化，请刷新后重试");
    if (formal && error.code === "V3_RECEIPT_PAYMENT_INVALID") throw createBusinessError(error.code, "订单到账凭据异常，请联系商家");
    if (formal && error.code === "V3_FORMAL_DIRECT_WEEK_NOT_FENCED") throw createBusinessError(error.code, "暂无法确认收货，请联系商家");
    throw error;
  }
  const order = await getOwnedOrder(openid, orderId);
  return { order, receiptCompleted: true, rewardProcessingStatus: "PENDING", rewardProcessingIncomplete: true };
}

async function getMyAgentInfo() {
  const openid = getOpenid();
  const userResult = await db.collection("users").where({ openid }).limit(2).get();
  if (userResult.data.length > 1) throw createBusinessError("USER_IDENTITY_AMBIGUOUS", "用户身份存在重复记录，请联系管理员");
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

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = isFormalOrderRuntime(process.env, context);
  if (!test && !formal) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用订单服务");
  try {
    const params = getParams(event);
    let data;
    switch (params.action) {
      case "createOrder":
        data = await createOrder(params, formal);
        break;
      case "listMyOrders":
        data = await listMyOrders(params, formal);
        break;
      case "getOrderDetail":
        data = await getOrderDetail(params, formal);
        break;
      case "findMyOrderByRequest":
        data = await findMyOrderByRequest(params, formal);
        break;
      case "getMyOrderSummary":
        data = await getMyOrderSummary(formal);
        break;
      case "cancelOrder":
        data = await cancelOrder(params, formal);
        break;
      case "getPaymentInfo":
        data = await getPaymentInfo(params, formal);
        break;
      case "submitPaymentDeclaration":
        data = await submitPaymentDeclarationSafely(params, formal);
        break;
      case "requestRefund":
        return failure("REFUND_APPLICATION_DISABLED", "暂不支持在线申请退款，请联系商家处理");
      case "confirmReceipt":
        data = await confirmReceipt(params, context, formal);
        break;
      case "getMyAgentInfo":
        if (formal) return failure("INVALID_REQUEST", "不支持的请求类型");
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
    if (formal) console.error("orderApi formal request failed");
    else console.error("orderApi failed", error);
    return failure("INTERNAL_ERROR", "订单服务暂不可用，请稍后重试");
  }
};
