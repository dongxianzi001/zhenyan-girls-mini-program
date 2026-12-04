const { isTestRuntime } = require("./_shared/test-runtime");
const { createHash } = require("crypto");
const cloud = require("wx-server-sdk");
const { ORDER_STATUS, canTransition } = require("./constants");
const adminIdentity = require("./adminIdentity");
const { bindReferralIfEligible } = require("./referral");
const { releaseTransactionNo } = require("./_shared/payment-transaction");
const { isFormalPaymentRuntime, recordFormalPaymentEvidence, validFormalPaymentEvidence } = require("./_shared/v3-formal-payment");
const { isFormalOrder, isFormalOrderRuntime, matchesFundDomain } = require("./_shared/v3-formal-order-runtime");
const { autoReceiveV3Order } = require("./_shared/v3-auto-receipt");
const { AUTO_RECEIPT_DELAY_MS } = require("./_shared/v3-receipt-due");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./_shared/v3-known-package");
const { recordV3LifetimePerformance } = require("./_shared/v3-lifetime-performance");
const { createSimulatedDirectReward } = require("./_shared/v3-simulated-direct");
const { recordV3SimulatedNationalSale } = require("./_shared/v3-simulated-national-sales");
const { recordV3DirectRecruit } = require("./_shared/v3-direct-recruit");
const { recordSimulatedMarkets } = require("./_shared/v3-simulated-markets");
const { recordFormalTeamSource } = require("./_shared/v3-formal-team-source");
const { runTransactionWithRetry } = require("./_shared/transaction-retry");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const ORDERS = "orders";
const USERS = "users";
const SETTINGS = "systemSettings";
const AUDIT_LOGS = "adminAuditLogs";
const MAX_PAGE_SIZE = 50;
const command = db.command;
const DEFAULT_LOW_STOCK_THRESHOLD = 5;
const NON_HISTORICAL_FUND_DOMAINS = ["FORMAL", "TEST_SIMULATION"];
const WHOLE_OBJECT_FIELDS = [
  "paymentDeclaration",
  "paymentReview",
  "refundRequest",
  "refundReview",
  "shippingInfo",
  "umbrellaRewardProcessing"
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

function assertV3OrderWritable(order, formal = false) {
  if (!order || order.economicDomain !== "V3") throw createBusinessError("HISTORICAL_ORDER_READ_ONLY", "历史订单仅供查询");
  if (formal ? !isFormalOrder(order) : order.fundDomain === "FORMAL" || order.isTestData === false) {
    throw createBusinessError("PAYMENT_ENVIRONMENT_MISMATCH", "订单资金域与当前入口不匹配");
  }
}

function replaceWholeObjects(data) {
  const result = Object.assign({}, data || {});
  WHOLE_OBJECT_FIELDS.forEach((field) => {
    if (result[field] && typeof result[field] === "object") {
      result[field] = command.set(result[field]);
    }
  });
  return result;
}

function normalizeText(value, maxLength, fieldName) {
  const text = String(value || "").trim();
  if (!text || text.length > maxLength) {
    throw createBusinessError("INVALID_REQUEST", `${fieldName}无效`);
  }
  return text;
}

function normalizeOptionalText(value, maxLength, fieldName) {
  const text = String(value || "").trim();
  if (text.length > maxLength) {
    throw createBusinessError("INVALID_REQUEST", `${fieldName}过长`);
  }
  return text;
}

function getParams(event) {
  return event.data && typeof event.data === "object"
    ? Object.assign({}, event, event.data)
    : event;
}

async function requireAdmin(context) {
  const result = await adminIdentity.isAdmin(db, context);
  if (!result.isAdmin) {
    throw createBusinessError("ADMIN_FORBIDDEN", "无管理员权限");
  }
  return result.identity;
}

function decodePaymentQr(params, validateSignature = false) {
  const raw = String(params.fileBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
  const mimeType = String(params.mimeType || "").toLowerCase();
  const extensions = { "image/jpeg": "jpg", "image/png": "png" };
  if (!raw || !extensions[mimeType]) {
    throw createBusinessError("INVALID_PAYMENT_QR", "仅支持 JPG 或 PNG 格式的付款二维码");
  }
  const fileContent = Buffer.from(raw, "base64");
  const maxSize = (validateSignature ? 4 : 5) * 1024 * 1024;
  const validType = extensions[mimeType] === "jpg"
    ? fileContent.subarray(0, 3).toString("hex") === "ffd8ff"
    : fileContent.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
  if (!fileContent.length || fileContent.length > maxSize || (validateSignature && !validType)) {
    throw createBusinessError("INVALID_PAYMENT_QR", "付款二维码文件无效或超过 5MB");
  }
  return { fileContent, extension: extensions[mimeType] };
}

async function getLowStockThreshold() {
  const result = await db.collection(SETTINGS).where({ key: "lowStockThreshold" }).limit(1).get();
  const threshold = Number(result.data[0] && result.data[0].value);
  return Number.isInteger(threshold) && threshold >= 0 ? threshold : DEFAULT_LOW_STOCK_THRESHOLD;
}

function normalizePage(value, defaultValue) {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : defaultValue;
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
  const order = result.data[0];
  if (!order) {
    throw createBusinessError("ORDER_NOT_FOUND", "订单不存在");
  }
  return order;
}

async function getTransactionOrder(transaction, orderId) {
  const result = await transaction.collection(ORDERS).where({ _id: orderId }).limit(1).get();
  const order = result.data[0];
  if (!order) throw createBusinessError("ORDER_NOT_FOUND", "订单不存在");
  return order;
}

async function getUserIdByOpenid(openid) {
  const result = await db.collection(USERS).where({ openid }).limit(1).get();
  return result.data[0] && result.data[0]._id;
}

async function getTransactionUserByOpenid(transaction, openid) {
  const result = await transaction.collection(USERS).where({ openid }).limit(2).get();
  if (result.data.length > 1) throw createBusinessError("USER_IDENTITY_AMBIGUOUS", "订单用户身份存在重复记录");
  return result.data[0] || null;
}

function maskedTransactionNo(order) {
  const value = String(order.thirdPartyTransactionNoNormalized || order.paymentDeclaration && order.paymentDeclaration.thirdPartyTransactionNo || "");
  return value.length > 8 ? value.slice(0, 4) + "****" + value.slice(-4) : value;
}

async function writeOrderAudit(transaction, identity, action, order, afterStatus, extra) {
  const details = extra || {};
  await transaction.collection(AUDIT_LOGS).add({ data: {
    action,
    targetType: "ORDER",
    targetId: order._id,
    orderId: order._id,
    orderNo: order.orderNo || "",
    operatorUserId: identity.uid || identity.openId || "",
    adminUid: identity.uid || "",
    adminOpenId: identity.openId || "",
    beforeStatus: order.status,
    afterStatus,
    orderAmountFen: Number(order.payAmountFen) || 0,
    thirdPartyTransactionNoMasked: maskedTransactionNo(order),
    operationReason: String(details.reason || details.remark || details.paymentReview?.reason || details.refundReview?.remark || "").slice(0, 300),
    refundAmountFen: Number(details.refundAmountFen || order.refundRequest && order.refundRequest.amountFen || 0),
    refundRequest: details.refundRequest || order.refundRequest || null,
    requestId: String(details.requestId || ""),
    createdAt: db.serverDate()
  } });
}

async function bindReferralAfterPayment(order) {
  try {
    const transaction = { collection: db.collection.bind(db) };
    const buyer = await getTransactionUserByOpenid(transaction, order.openid);
    if (!buyer || (order.economicDomain !== "V3" && buyer.participantStatus === "INACTIVE") || (order.economicDomain === "V3" && buyer.status !== "active")) {
      throw createBusinessError("PARTICIPANT_INACTIVE", "已退出成员不能确认新的有效订单");
    }
    const userId = buyer._id;
    if (!userId) {
      console.warn("[referral-bind] payment user not found", { orderId: order._id });
      return { bound: false, reason: "userNotFound" };
    }
    return await bindReferralIfEligible({
      db,
      userId,
      orderId: order._id,
      orderNo: order.orderNo
    });
  } catch (error) {
    console.error("[referral-bind] payment bind failed", { orderId: order._id, message: error && error.message });
    return { bound: false, reason: "error" };
  }
}

function isExpiredPendingOrder(order) {
  if (order.status !== ORDER_STATUS.PENDING_PAYMENT || !order.expiresAt) {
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

function maskAdminIdentity(identity) {
  const value = identity.uid || identity.openId || "";
  return value.length > 8 ? value.slice(0, 4) + "****" + value.slice(-4) : "****";
}

function logAdminAction(identity, order, newStatus, action) {
  console.log("[admin-order-action]", JSON.stringify({
    adminIdentity: maskAdminIdentity(identity),
    orderId: order._id,
    orderNo: order.orderNo,
    oldStatus: order.status,
    newStatus,
    action,
    timestamp: new Date().toISOString()
  }));
}

async function closeExpiredOrderIfNeeded(order) {
  if (!order || order.economicDomain !== "V3" || !isExpiredPendingOrder(order)) {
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
  if (updateResult.stats && updateResult.stats.updated > 0) {
    logStatusChange(previousOrder, ORDER_STATUS.CLOSED, "expireOrder");
  }
  return updated;
}

async function transitionOrder(identity, order, expectedStatus, nextStatus, action, fields) {
  const current = await closeExpiredOrderIfNeeded(order);
  if (current.status !== expectedStatus || !canTransition(current.status, nextStatus)) {
    throw createBusinessError("INVALID_ORDER_STATUS", "当前订单状态不允许此操作");
  }
  const previousOrder = {
    _id: current._id,
    orderNo: current.orderNo,
    status: current.status
  };
  const updateResult = await db.collection(ORDERS)
    .where({ _id: current._id, status: expectedStatus })
    .update({
      data: replaceWholeObjects(Object.assign({}, fields || {}, {
        status: nextStatus,
        updatedAt: db.serverDate()
      }))
    });
  if (updateResult.stats && updateResult.stats.updated === 0) {
    throw createBusinessError("INVALID_ORDER_STATUS", "订单状态已变化，请刷新后重试");
  }
  const updated = await getOrderById(current._id);
  if (updated.status !== nextStatus) {
    throw createBusinessError("INVALID_ORDER_STATUS", "订单状态已变化，请刷新后重试");
  }
  logStatusChange(previousOrder, nextStatus, action);
  logAdminAction(identity, previousOrder, nextStatus, action);
  return updated;
}

async function transitionOrderWithAudit(identity, order, expectedStatus, nextStatus, action, fields, expectedPaymentReviewVersion, formal = false) {
  assertV3OrderWritable(order, formal);
  const current = formal ? order : await closeExpiredOrderIfNeeded(order);
  const previousOrder = { _id: current._id, orderNo: current.orderNo, status: current.status };
  await db.runTransaction(async (transaction) => {
    const latest = await getTransactionOrder(transaction, current._id);
    assertV3OrderWritable(latest, formal);
    if (latest.status !== expectedStatus || !canTransition(latest.status, nextStatus)) {
      throw createBusinessError("INVALID_ORDER_STATUS", "当前订单状态不允许此操作");
    }
    if (formal && nextStatus === ORDER_STATUS.SHIPPED) {
      const evidence = await transaction.collection("v3FormalPaymentEvidence").where({ _id: `V3_FORMAL_PAYMENT:${latest._id}` }).limit(1).get();
      if (!validFormalPaymentEvidence(latest, evidence.data[0])) {
        throw createBusinessError("V3_FORMAL_PAYMENT_EVIDENCE_INVALID", "正式到账凭据异常，暂不能发货");
      }
    }
    if (expectedStatus === ORDER_STATUS.PAYMENT_REVIEW && nextStatus === ORDER_STATUS.PENDING_PAYMENT) {
      assertPaymentReviewVersion(latest, expectedPaymentReviewVersion);
      const beforeAt = current.paymentDeclaration && current.paymentDeclaration.declaredAt;
      const latestAt = latest.paymentDeclaration && latest.paymentDeclaration.declaredAt;
      const beforeTime = beforeAt == null ? NaN : new Date(beforeAt).getTime();
      const latestTime = latestAt == null ? NaN : new Date(latestAt).getTime();
      if (!Number.isFinite(beforeTime) || !Number.isFinite(latestTime) || beforeTime !== latestTime
        || latest.thirdPartyTransactionNoNormalized !== current.thirdPartyTransactionNoNormalized) {
        throw createBusinessError("PAYMENT_DECLARATION_CHANGED", "付款申报已更新，请刷新订单后重新审核");
      }
    }
    const data = replaceWholeObjects(Object.assign({}, fields || {}, { status: nextStatus, updatedAt: db.serverDate() }));
    if (expectedStatus === ORDER_STATUS.PAYMENT_REVIEW && nextStatus === ORDER_STATUS.PENDING_PAYMENT) {
      if (formal) {
        const evidence = await transaction.collection("v3FormalPaymentEvidence").where({
          _id: `V3_FORMAL_PAYMENT:${latest._id}`
        }).limit(1).get();
        if (evidence.data.length || latest.paymentReview?.status !== "PENDING") {
          throw createBusinessError("V3_FORMAL_PAYMENT_EVIDENCE_CONFLICT", "正式到账状态异常，不能退回");
        }
      }
      await releaseTransactionNo(transaction, db, {
        transactionNo: latest.thirdPartyTransactionNoNormalized,
        orderId: latest._id,
        orderNo: latest.orderNo,
        reason: data.paymentReview && data.paymentReview.reason,
        formal
      });
      data.thirdPartyTransactionNoNormalized = "";
      data.paymentDeclarationHistory = (Array.isArray(latest.paymentDeclarationHistory) ? latest.paymentDeclarationHistory : []).concat([latest.paymentDeclaration]).filter(Boolean).slice(-20);
      data.paymentDeclaration = null;
    }
    const updated = await transaction.collection(ORDERS).doc(current._id).update({ data });
    if (formal && updated?.stats?.updated !== 1) {
      throw createBusinessError("INVALID_ORDER_STATUS", "订单状态已变化，请刷新后重试");
    }
    await writeOrderAudit(transaction, identity, action, latest, nextStatus, fields);
  });
  const updated = await getOrderById(current._id);
  logStatusChange(previousOrder, nextStatus, action);
  logAdminAction(identity, previousOrder, nextStatus, action);
  return updated;
}

function normalizeShippingInfo(params) {
  const company = String(params.company || "").trim();
  const trackingNo = String(params.trackingNo || "").trim();
  if (!company || !trackingNo || company.length > 50 || trackingNo.length > 100) {
    throw createBusinessError("INVALID_SHIPPING_INFO", "请填写有效的物流公司和物流单号");
  }
  return { company, trackingNo };
}

function maskPhone(phone) {
  const value = String(phone || "");
  return value.length >= 7 ? value.slice(0, 3) + "****" + value.slice(-4) : "****";
}

function toListItem(order) {
  const address = order.addressSnapshot || {};
  return {
    _id: order._id,
    orderNo: order.orderNo,
    economicDomain: order.economicDomain || "",
    status: order.status,
    createdAt: order.createdAt,
    shippedAt: order.shippedAt || null,
    totalQuantity: order.totalQuantity,
    payAmountFen: order.payAmountFen,
    receiverName: address.receiverName || "",
    maskedPhone: maskPhone(address.phone),
    items: (Array.isArray(order.items) ? order.items.filter(Boolean) : []).map((item) => ({
      productId: item.productId,
      name: item.name,
      quantity: item.quantity
    }))
  };
}

function isHistoricalOrder(order) {
  return order.economicDomain !== "V3" && order.isTestData !== true
    && !NON_HISTORICAL_FUND_DOMAINS.includes(order.fundDomain);
}

function historicalOrderDetail(order) {
  const { _id, orderNo, status, economicDomain, createdAt, paidAt, shippedAt, receivedAt, closedAt, refundedAt,
    totalQuantity, goodsAmountFen, freightFen, payAmountFen, addressSnapshot, shippingInfo,
    refundRequest, refundReview, items } = order;
  return {
    _id, orderNo, status, economicDomain, createdAt, paidAt, shippedAt, receivedAt, closedAt, refundedAt,
    totalQuantity, goodsAmountFen, freightFen, payAmountFen,
    addressSnapshot: addressSnapshot ? { receiverName: addressSnapshot.receiverName, phone: maskPhone(addressSnapshot.phone),
      province: addressSnapshot.province, city: addressSnapshot.city, district: addressSnapshot.district } : null,
    shippingInfo: shippingInfo ? { company: shippingInfo.company, trackingNo: shippingInfo.trackingNo } : null,
    refundRequest: refundRequest ? { amountFen: refundRequest.amountFen, reason: refundRequest.reason, requestedAt: refundRequest.requestedAt } : null,
    refundReview: refundReview ? { status: refundReview.status, remark: refundReview.remark, refundedAt: refundReview.refundedAt } : null,
    items: (Array.isArray(items) ? items.filter(Boolean) : []).map(({ name, quantity, priceFen, subtotalFen }) =>
      ({ name, quantity, priceFen, subtotalFen }))
  };
}

function buildOrderQuery(params, formal) {
  const status = String(params.status || "").trim();
  const keyword = String(params.keyword || "").trim();
  const domain = String(params.economicDomain || "").trim();
  const history = formal && params.historyOnly === true;
  const fund = history ? { economicDomain: command.nin(["V3"]),
    fundDomain: command.nin(NON_HISTORICAL_FUND_DOMAINS), isTestData: command.nin([true]) }
    : formal ? { economicDomain: "V3", fundDomain: "FORMAL", isTestData: false } : {};
  const buyerUserId = params.buyerUserId == null ? "" : getOrderId(params.buyerUserId);
  if (buyerUserId.length > 128) throw createBusinessError("INVALID_REQUEST", "会员编号无效");
  if ((history || params.receiptDue === true) && buyerUserId) throw createBusinessError("INVALID_REQUEST", "当前筛选不支持按会员查询");
  if (buyerUserId) Object.assign(fund, formal ? { buyerUserId } : {
    buyerUserId, economicDomain: "V3", fundDomain: command.nin(["FORMAL"]), isTestData: command.nin([false])
  });
  if (history && (domain || params.receiptDue === true)) throw createBusinessError("INVALID_REQUEST", "历史订单不可使用 V3 到期收货筛选");
  if (params.receiptDue === true) {
    if (keyword || (status && status !== ORDER_STATUS.SHIPPED) || (domain && domain !== "V3")) {
      throw createBusinessError("INVALID_REQUEST", "到期收货筛选不能与其他条件组合");
    }
    return { query: { ...fund, economicDomain: "V3", status: ORDER_STATUS.SHIPPED,
      shippedAt: command.lte(new Date(Date.now() - AUTO_RECEIPT_DELAY_MS)) }, status: ORDER_STATUS.SHIPPED };
  }
  if (domain && domain !== "V3") throw createBusinessError("INVALID_REQUEST", "订单类型无效");
  if (keyword.length > 100) {
    throw createBusinessError("INVALID_REQUEST", "搜索关键词过长");
  }
  const baseQuery = { ...fund };
  if (domain) baseQuery.economicDomain = domain;
  if (status) {
    if (history && status === "REFUND") {
      baseQuery.status = command.in([ORDER_STATUS.REFUND_REVIEW, ORDER_STATUS.REFUND_PENDING, ORDER_STATUS.REFUNDING, ORDER_STATUS.REFUNDED]);
    } else if (!Object.prototype.hasOwnProperty.call(ORDER_STATUS, status)) {
      throw createBusinessError("INVALID_ORDER_STATUS", "订单状态无效");
    } else {
      baseQuery.status = status;
    }
  }
  if (!keyword) {
    return { query: baseQuery, status };
  }
  const expression = new db.RegExp({ regexp: keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), options: "i" });
  return {
    query: command.or(
      Object.assign({}, baseQuery, { orderNo: expression }),
      Object.assign({}, baseQuery, { "addressSnapshot.receiverName": expression }),
      Object.assign({}, baseQuery, { "addressSnapshot.phone": expression })
    ),
    status
  };
}

async function listOrders(params, context, formal = false) {
  await requireAdmin(context);
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_PAGE_SIZE);
  const { query, status } = buildOrderQuery(params, formal);
  const collection = db.collection(ORDERS).where(query);
  if (!formal && status === ORDER_STATUS.PENDING_PAYMENT) {
    // Closed orders leave the query; fill the same page before advancing it.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const result = await collection.orderBy("createdAt", "desc").skip((page - 1) * pageSize).limit(pageSize).get();
      const checked = await Promise.all(result.data.map(closeExpiredOrderIfNeeded));
      if (checked.every((order) => order && order.status === ORDER_STATUS.PENDING_PAYMENT
        && (order.economicDomain !== "V3" || !isExpiredPendingOrder(order)))) {
        const count = await collection.count();
        return { list: checked.map(toListItem), economicDomain: params.economicDomain === "V3" ? "V3" : "",
          receiptDue: false, page, pageSize, total: count.total, hasMore: page * pageSize < count.total };
      }
    }
    throw createBusinessError("ORDER_LIST_REFRESH_REQUIRED", "订单状态正在更新，请重试");
  }
  let sorted = params.receiptDue === true
    ? collection.orderBy("shippedAt", "asc").orderBy("_id", "asc")
    : collection.orderBy("createdAt", "desc");
  if (formal && params.receiptDue !== true) sorted = sorted.orderBy("_id", "desc");
  const [countResult, listResult] = await Promise.all([
    collection.count(), sorted.skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  const list = formal ? listResult.data : await Promise.all(listResult.data.map(closeExpiredOrderIfNeeded));
  const historyOnly = formal && params.historyOnly === true;
  if (historyOnly && list.some((order) => !isHistoricalOrder(order))) {
    throw createBusinessError("HISTORICAL_ORDER_SCOPE_INVALID", "历史订单范围异常，请联系管理员");
  }
  return {
    list: list.map((order) => formal ? { ...toListItem(order), paymentExpired: isExpiredPendingOrder(order) } : toListItem(order)),
    economicDomain: !historyOnly && (formal || params.receiptDue === true || params.economicDomain === "V3") ? "V3" : "",
    ...(formal ? { formalOrder: true, historyOnly } : {}),
    receiptDue: params.receiptDue === true,
    page,
    pageSize,
    total: countResult.total,
    hasMore: page * pageSize < countResult.total
  };
}

async function getOrder(params, context, { formal = false, formalPayment = false, formalOrder = false } = {}) {
  await requireAdmin(context);
  const found = await getOrderById(getOrderId(params.orderId));
  if (formalOrder && isHistoricalOrder(found)) {
    return { order: historicalOrderDetail(found), formalOrder: true, historyOnly: true };
  }
  if (formal && !isFormalOrder(found)) throw createBusinessError("PAYMENT_ENVIRONMENT_MISMATCH", "该订单不属于正式 V3");
  const order = formal ? found : await closeExpiredOrderIfNeeded(found);
  let receiptTasks = null;
  let referralAtReceipt = null;
  if (order.economicDomain === "V3" && order.status === "RECEIVED") {
    try {
      const eventId = `ORDER_RECEIVED:${order._id}`;
      const result = await db.collection("v3EconomicTasks").where({ eventId, domain: "V3" }).limit(10).get();
      const kinds = ["LIFETIME", "DIRECT_RECRUIT"];
      if (formal) kinds.push("MARKET_FORMAL");
      else kinds.push("DIRECT_SIMULATION", "NATIONAL_SIMULATION", "MARKET_SIMULATION");
      receiptTasks = kinds.map((kind) => {
        const matches = result.data.filter((task) => task.kind === kind && task._id === `V3_TASK:${kind}:${eventId}` && matchesFundDomain(task, formal));
        const task = matches.length === 1 ? matches[0] : null;
        return { kind, status: task && ["DONE", "PENDING"].includes(task.status) ? task.status : "UNKNOWN",
          lastErrorCode: task && /^[A-Z0-9_]{1,80}$/.test(task.lastErrorCode || "") ? task.lastErrorCode : "" };
      });
    } catch (_) { receiptTasks = null; }
    try {
      const eventId = `ORDER_RECEIVED:${order._id}`;
      const scope = formal ? { fundDomain: "FORMAL", isTestData: false } : {};
      const events = await db.collection("v3EconomicEvents").where({ ...scope, _id: eventId, domain: "V3",
        type: "ORDER_RECEIVED", orderId: order._id, buyerMemberId: order.buyerMemberId }).limit(1).get();
      const event = events.data[0];
      const ancestors = event?.ancestorMemberIds;
      if (matchesFundDomain(event, formal) && Array.isArray(ancestors)
        && new Set(ancestors).size === ancestors.length && !ancestors.includes(order.buyerMemberId)
        && ancestors.every((id) => typeof id === "string" && id.startsWith("V3_MEMBER:") && id.length > "V3_MEMBER:".length)) {
        referralAtReceipt = { ancestorUserIds: ancestors.map((id) => id.slice("V3_MEMBER:".length)) };
      }
    } catch (_) { referralAtReceipt = null; }
  }
  return { order, paymentReviewVersion: paymentReviewVersion(order), receiptTasks, referralAtReceipt,
    canRegisterUnpaidAcceptance: formalOrder && order._id === require("./unpaid-acceptance").orderId && !order.economicExclusion,
    ...(formal ? { formalOrder: true, formalPaymentReview: formalPayment } : {}) };
}

async function manageV3AfterSales(params, context, formal) {
  const identity = await requireAdmin(context);
  const orderId = getOrderId(params.orderId);
  const order = await getOrderById(orderId);
  assertV3OrderWritable(order, formal);
  const scope = { domain: "V3", fundDomain: formal ? "FORMAL" : "TEST_SIMULATION", isTestData: !formal,
    action: "V3_AFTER_SALES_NOTE", targetType: "ORDER", targetId: orderId };
  if (params.action === "listV3AfterSalesNotes") {
    const page = normalizePage(params.page, 1);
    if (page > 1000) throw createBusinessError("INVALID_REQUEST", "页码超出范围");
    const query = db.collection(AUDIT_LOGS).where(scope);
    const [count, result] = await Promise.all([query.count(), query.orderBy("createdAt", "desc").orderBy("_id", "desc")
      .skip((page - 1) * 10).limit(10).get()]);
    return { formal, total: count.total, list: result.data.map(({ _id, note, createdAt, operatorIdMasked }) =>
      ({ _id, note, createdAt, operatorIdMasked })) };
  }
  const note = normalizeText(params.note, 500, "售后备注");
  const requestId = typeof params.requestId === "string" ? params.requestId : "";
  const operatorId = identity.uid || identity.openId;
  if (!note || !/^[a-z0-9-]{12,64}$/i.test(requestId) || !operatorId) {
    throw createBusinessError("INVALID_REQUEST", "请填写有效的售后备注");
  }
  const operator = createHash("sha256").update((identity.uid ? "uid:" : "openid:") + operatorId).digest("hex").slice(0, 12);
  const _id = `V3_AFTER_SALES:${createHash("sha256").update(JSON.stringify([orderId, operator, requestId])).digest("hex")}`;
  await runTransactionWithRetry(db, async (tx) => {
    const collection = tx.collection(AUDIT_LOGS);
    const existing = (await collection.where({ _id }).limit(1).get()).data[0];
    if (existing) {
      if (existing.note !== note || Object.entries(scope).some(([key, value]) => existing[key] !== value)) {
        throw createBusinessError("INVALID_REQUEST", "此记录已提交，请刷新后核对");
      }
      return;
    }
    await collection.add({ data: { ...scope, _id, note, operatorIdMasked: operator, createdAt: db.serverDate() } });
  }, { step: "v3-admin-after-sales-note" });
  return { formal, saved: true };
}

function paymentReviewVersion(order) {
  const declaration = order && order.paymentDeclaration;
  const timestamp = declaration && declaration.declaredAt != null ? new Date(declaration.declaredAt).getTime() : NaN;
  const number = order && order.thirdPartyTransactionNoNormalized;
  if (!Number.isFinite(timestamp) || typeof number !== "string" || !number) return "";
  const paymentTime = declaration.paymentTime == null ? null : new Date(declaration.paymentTime).getTime();
  if (paymentTime !== null && !Number.isFinite(paymentTime)) return "";
  return createHash("sha256").update(JSON.stringify([order._id, timestamp, number, declaration.payerName,
    paymentTime, declaration.proofImage, declaration.amountFen, order.payAmountFen])).digest("hex");
}

function assertPaymentReviewVersion(order, version) {
  const current = paymentReviewVersion(order);
  if (!current || typeof version !== "string" || version !== current) {
    throw createBusinessError("PAYMENT_DECLARATION_CHANGED", "付款申报已更新或缺少核验信息，请刷新订单后重新审核");
  }
}

async function confirmPayment(params, context, formal = false) {
  const identity = await requireAdmin(context);
  const confirmedBy = identity.uid || identity.openId || "";
  const orderId = getOrderId(params.orderId);
  const result = await runTransactionWithRetry(db, async (transaction) => {
    const order = await getTransactionOrder(transaction, orderId);
    assertV3OrderWritable(order, formal);
    if (formal && order.paymentReview?.status === "CONFIRMED") {
      assertPaymentReviewVersion(order, params.paymentReviewVersion);
      const evidence = await recordFormalPaymentEvidence({ transaction, order, confirmedBy, confirmedAt: new Date(),
        reviewVersion: params.paymentReviewVersion, actualAmountFen: params.actualAmountFen, actualTransactionNo: params.actualTransactionNo, bankReceivedDate: params.bankReceivedDate, bankVoucherRef: params.bankVoucherRef });
      if (evidence.created) throw createBusinessError("V3_FORMAL_PAYMENT_EVIDENCE_CONFLICT", "正式到账凭据异常");
      return { previousOrder: order, referral: { bound: false, reason: "PENDING_RECEIPT" }, replayed: true };
    }
    if (order.status !== ORDER_STATUS.PAYMENT_REVIEW || !canTransition(order.status, ORDER_STATUS.PAID)) {
      throw createBusinessError("INVALID_ORDER_STATUS", "当前订单不允许确认到账");
    }
    assertPaymentReviewVersion(order, params.paymentReviewVersion);
    const confirmedAt = new Date();
    let paymentEvidence;
    const buyer = await getTransactionUserByOpenid(transaction, order.openid);
    if (!buyer || (order.economicDomain !== "V3" && buyer.participantStatus === "INACTIVE") || (order.economicDomain === "V3" && buyer.status !== "active")) {
      throw createBusinessError("PARTICIPANT_INACTIVE", "已退出成员不能确认新的有效订单");
    }
    const userId = buyer._id;
    if (!userId) throw createBusinessError("USER_NOT_FOUND", "订单用户不存在");
    if (order.economicDomain === "V3") {
      if (order.buyerUserId !== userId || order.buyerMemberId !== `V3_MEMBER:${userId}`
        || order.businessBaseline !== "V3-BUSINESS-BASELINE-20261031-REV2") {
        throw createBusinessError("V3_ORDER_IDENTITY_INVALID", "订单会员归属异常");
      }
      const [members, identities] = await Promise.all([
        transaction.collection("v3EconomicMembers").where({ _id: order.buyerMemberId }).limit(1).get(),
        transaction.collection("v3InitialMemberIdentities").where({ _id: `INITIAL_MEMBER:${userId}` }).limit(1).get()
      ]);
      const member = members.data[0];
      const proof = identities.data[0];
      if (!member || member.domain !== "V3" || member.userId !== userId || !proof || proof.domain !== "V3"
        || proof.memberId !== order.buyerMemberId || proof.userId !== userId || proof.type !== "INITIAL_MEMBER"
        || proof.level !== "MEMBER" || !proof.createdAt || !proof.effectiveAt) {
        throw createBusinessError("V3_MEMBER_NOT_READY", "订单会员凭证异常");
      }
      const items = Array.isArray(order.items) ? order.items : [];
      const invalidItem = items.some((item) => !item || item.productType !== "PACKAGE"
        || !Number.isSafeInteger(item.priceFen) || item.priceFen <= 0 || !Number.isSafeInteger(item.quantity) || item.quantity <= 0
        || !Number.isSafeInteger(item.subtotalFen) || item.subtotalFen !== item.priceFen * item.quantity);
      const itemTotal = items.reduce((total, item) => total + (item && Number.isSafeInteger(item.subtotalFen) ? item.subtotalFen : 0), 0);
      if (!order.paymentDeclaration || !items.length || invalidItem || !Number.isSafeInteger(itemTotal)
        || !Number.isSafeInteger(order.goodsAmountFen) || order.goodsAmountFen <= 0 || itemTotal !== order.goodsAmountFen
        || order.freightFen !== 0 || order.payAmountFen !== order.goodsAmountFen) {
        throw createBusinessError("V3_PAYMENT_EVIDENCE_INVALID", "订单金额或付款声明异常");
      }
      // Reject invalid immutable package evidence before stock is deducted.
      const evidence = { packageCode: order.packageCode, amountFen: itemTotal,
        rewardConfigSnapshot: order.rewardConfigSnapshot, performanceConfigSnapshot: order.performanceConfigSnapshot };
      const known = isKnownPackageOrder(order, evidence);
      const configured = !known && isConfiguredPackageOrder(order, evidence);
      const performance = order.performanceConfigSnapshot;
      if ((!known && !configured) || (known && (!order.rewardConfigSnapshot || order.rewardConfigSnapshot.directEligible !== true
        || !performance || performance.teamPerformanceEligible !== true || performance.agentUpgradeEligible !== true
        || performance.directRecruitEligible !== ["PRINCIPAL", "PARTNER"].includes(order.packageCode)))) {
        throw createBusinessError("V3_PACKAGE_CONFIGURATION_NOT_READY", "订单套餐快照不符合 V3 规则，未确认到账或扣减库存");
      }
      if (formal) {
        paymentEvidence = await recordFormalPaymentEvidence({ transaction, order, confirmedBy, confirmedAt,
          reviewVersion: params.paymentReviewVersion, actualAmountFen: params.actualAmountFen, actualTransactionNo: params.actualTransactionNo, bankReceivedDate: params.bankReceivedDate, bankVoucherRef: params.bankVoucherRef });
      } else {
        const transactionNo = order.thirdPartyTransactionNoNormalized;
        const declaration = order.paymentDeclaration;
        if (typeof transactionNo !== "string" || !/^TEST_TX_\S+$/.test(transactionNo)
          || declaration.thirdPartyTransactionNoNormalized !== transactionNo
          || declaration.thirdPartyTransactionNo !== transactionNo || declaration.amountFen !== order.payAmountFen) {
          throw createBusinessError("INVALID_TEST_TRANSACTION", "测试付款申报或交易号异常");
        }
        const claimId = `PAYMENT_TX:${createHash("sha256").update(transactionNo).digest("hex")}`;
        const claims = await transaction.collection("paymentTransactionClaims").where({ _id: claimId }).limit(1).get();
        const claim = claims.data[0];
        if (!claim || claim.status !== "ACTIVE" || claim.orderId !== order._id || claim.normalizedTransactionNo !== transactionNo) {
          throw createBusinessError("INVALID_TEST_TRANSACTION", "测试交易号归属异常");
        }
      }
      const seenProducts = new Set();
      for (const item of items) {
        if (typeof item.productId !== "string" || !item.productId.trim() || seenProducts.has(item.productId)) {
          throw createBusinessError("V3_STOCK_ITEM_INVALID", "订单商品信息异常，无法扣减库存");
        }
        seenProducts.add(item.productId);
        const found = await transaction.collection("products").where({ _id: item.productId }).limit(1).get();
        const product = found.data[0];
        if (!product || product.economicDomain !== "V3" || (formal && !matchesFundDomain(product, true))
          || !Number.isSafeInteger(product.stock) || product.stock < item.quantity) {
          throw createBusinessError("INSUFFICIENT_STOCK", "库存不足或商品不可用，请先核对库存");
        }
        const updated = await transaction.collection("products").doc(item.productId).update({ data: { stock: product.stock - item.quantity, updatedAt: db.serverDate() } });
        if (updated?.stats && updated.stats.updated !== 1) throw createBusinessError("V3_STOCK_ITEM_INVALID", "扣减库存失败，请重试");
      }
    }
    const referral = { bound: false, reason: "PENDING_RECEIPT" };
    const updated = await transaction.collection(ORDERS).doc(order._id).update({
      data: {
        status: ORDER_STATUS.PAID,
        stockDeductedAt: db.serverDate(),
        paidAt: db.serverDate(),
        paymentReview: command.set(Object.assign({}, order.paymentReview || {}, {
          status: "CONFIRMED",
          confirmedBy,
          confirmedAt,
          ...(formal ? { evidenceId: paymentEvidence.evidenceId, reviewVersion: params.paymentReviewVersion, message: "已核实实际到账" }
            : { message: "测试环境已模拟确认到账" })
        })),
        updatedAt: db.serverDate()
      }
    });
    if (updated?.stats && updated.stats.updated !== 1) throw createBusinessError("ORDER_NOT_FOUND", "订单状态更新失败，请重试");
    await writeOrderAudit(transaction, identity, "PAYMENT_CONFIRMED", order, ORDER_STATUS.PAID, { requestId: params.requestId });
    return { previousOrder: order, referral };
  }, { step: "v3-confirm-payment" });
  const data = result.result || result;
  const updated = await getOrderById(orderId);
  if (!data.replayed) {
    logStatusChange(data.previousOrder, ORDER_STATUS.PAID, "confirmPayment");
    logAdminAction(identity, data.previousOrder, ORDER_STATUS.PAID, "confirmPayment");
  }
  return { order: updated, referral: data.referral };
}

async function rejectPaymentDeclaration(params, context, formal = false) {
  const identity = await requireAdmin(context);
  const order = await getOrderById(getOrderId(params.orderId));
  assertV3OrderWritable(order, formal);
  assertPaymentReviewVersion(order, params.paymentReviewVersion);
  const reason = normalizeText(params.reason, 300, "退回原因");
  const updated = await transitionOrderWithAudit(
    identity,
    order,
    ORDER_STATUS.PAYMENT_REVIEW,
    ORDER_STATUS.PENDING_PAYMENT,
    "PAYMENT_RETURNED",
    { paymentReview: Object.assign({}, order.paymentReview || {}, { status: "REJECTED", reason, reviewedBy: identity.uid || identity.openId || "", reviewedAt: new Date() }) },
    params.paymentReviewVersion,
    formal
  );
  return { order: updated };
}

async function rejectUnconfirmedRefundAction(params, context) {
  await requireAdmin(context);
  const order = await getOrderById(getOrderId(params.orderId));
  assertV3OrderWritable(order);
  throw createBusinessError("V3_REFUND_POLICY_UNCONFIRMED", "V3 异常售后处理规则待确认，当前仅可查看记录");
}

async function approveRefund(params, context) {
  const identity = await requireAdmin(context);
  const order = await getOrderById(getOrderId(params.orderId));
  const remark = normalizeOptionalText(params.remark, 300, "审核备注");
  const updated = await transitionOrderWithAudit(
    identity,
    order,
    ORDER_STATUS.REFUND_REVIEW,
    ORDER_STATUS.REFUND_PENDING,
    "REFUND_APPROVED",
    {
      refundPendingAt: db.serverDate(),
      refundReview: {
        status: "APPROVED",
        remark,
        message: "",
        reviewedBy: identity.uid || identity.openId || "",
        reviewedAt: db.serverDate()
      }
    }
  );
  return { order: updated };
}

async function rejectRefund(params, context) {
  const identity = await requireAdmin(context);
  const order = await getOrderById(getOrderId(params.orderId));
  const remark = normalizeText(params.remark, 300, "拒绝原因");
  const refundRequest = order.refundRequest && typeof order.refundRequest === "object"
    ? Object.assign({}, order.refundRequest)
    : null;
  const updated = await transitionOrderWithAudit(
    identity,
    order,
    ORDER_STATUS.REFUND_REVIEW,
    ORDER_STATUS.PAID,
    "REFUND_REJECTED",
    {
      refundRequest,
      refundReview: Object.assign({}, order.refundReview || {}, {
        status: "REJECTED",
        remark,
        message: "退款申请未通过，订单可继续正常履约",
        reviewedBy: identity.uid || identity.openId || "",
        reviewedAt: db.serverDate()
      }),
      refundPendingAt: null,
      refundedAt: null
    }
  );
  return { order: updated };
}

async function confirmRefunded(params, context) {
  const identity = await requireAdmin(context);
  const order = await getOrderById(getOrderId(params.orderId));
  const remark = normalizeOptionalText(params.remark, 300, "退款备注");
  const updated = await transitionOrderWithAudit(
    identity,
    order,
    ORDER_STATUS.REFUND_PENDING,
    ORDER_STATUS.REFUNDED,
    "REFUND_CONFIRMED",
    {
      refundedAt: db.serverDate(),
      refundReview: {
        status: "COMPLETED",
        remark,
        message: "",
        reviewedBy: order.refundReview && order.refundReview.reviewedBy || "",
        reviewedAt: order.refundReview && order.refundReview.reviewedAt || null,
        refundedBy: identity.uid || identity.openId || "",
        refundedAt: db.serverDate()
      }
    }
  );
  return { order: updated };
}

async function uploadPaymentQr(params, context, formal = false) {
  const identity = await requireAdmin(context);
  const image = decodePaymentQr(params, formal || params.v3Settings === true);
  const cloudPath = `payment-qrs/${Date.now()}_${Math.random().toString(36).slice(2, 10)}.${image.extension}`;
  const uploaded = await cloud.uploadFile({ cloudPath, fileContent: image.fileContent });
  console.log("[payment-qr-upload]", JSON.stringify({ operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return { fileID: uploaded.fileID };
}

async function shipOrder(params, context, formal = false) {
  const identity = await requireAdmin(context);
  const order = await getOrderById(getOrderId(params.orderId));
  const shippingInfo = normalizeShippingInfo(params);
  const updated = await transitionOrderWithAudit(
    identity,
    order,
    ORDER_STATUS.PAID,
    ORDER_STATUS.SHIPPED,
    "shipOrder",
    {
      shippingInfo,
      shippedAt: db.serverDate()
    },
    undefined,
    formal
  );
  return { order: updated };
}

async function listPendingV3Tasks(params, context) {
  await requireAdmin(context);
  const page = normalizePage(params.page, 1);
  if (page > 1000) throw createBusinessError("INVALID_REQUEST", "页码超出范围");
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_PAGE_SIZE);
  const collection = db.collection("v3EconomicTasks").where({ domain: "V3", status: "PENDING" });
  const [count, result] = await Promise.all([
    collection.count(),
    collection.orderBy("createdAt", "asc").orderBy("_id", "asc").skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  return { page, pageSize, total: count.total, list: result.data.map((task) => {
    const eventId = typeof task.eventId === "string" ? task.eventId : "";
    const orderId = eventId.startsWith("ORDER_RECEIVED:") ? eventId.slice("ORDER_RECEIVED:".length) : "";
    return { _id: task._id, kind: task.kind, orderId, attempts: task.attempts, lastErrorCode: task.lastErrorCode || "", createdAt: task.createdAt };
  }) };
}

async function processV3DueReceipt(params, context, formal = false) {
  const identity = await requireAdmin(context);
  const operatorId = String(identity.uid || identity.openId || "").trim();
  if (!operatorId) throw createBusinessError("ADMIN_FORBIDDEN", "无法确认管理员身份");
  const receipt = await autoReceiveV3Order({ db, orderId: getOrderId(params.orderId), runtimeContext: context, formal, actor: { type: "ADMIN", id: operatorId } });
  if (!receipt.eventId) return { receipt, processing: null };
  const args = { db, eventId: receipt.eventId, runtimeContext: context, formal };
  const processing = {};
  const handlers = [["lifetime", "LIFETIME", recordV3LifetimePerformance], ["directRecruit", "DIRECT_RECRUIT", recordV3DirectRecruit]];
  if (formal) handlers.push(["marketFormal", "MARKET_FORMAL", recordFormalTeamSource]);
  else handlers.push(
    ["directSimulation", "DIRECT_SIMULATION", createSimulatedDirectReward], ["nationalSimulation", "NATIONAL_SIMULATION", recordV3SimulatedNationalSale],
    ["marketSimulation", "MARKET_SIMULATION", recordSimulatedMarkets]);
  for (const [key, kind, handler] of handlers) {
    const taskId = `V3_TASK:${kind}:${receipt.eventId}`;
    const scope = { _id: taskId, domain: "V3", kind, eventId: receipt.eventId, status: "PENDING",
      ...(formal ? { fundDomain: "FORMAL", isTestData: false } : {}) };
    let matched = false;
    try {
      const taskResult = await db.collection("v3EconomicTasks").where({ _id: taskId }).limit(1).get();
      const task = taskResult.data[0];
      if (!task && kind === "MARKET_SIMULATION") {
        const event = await db.collection("v3EconomicEvents").where({ _id: receipt.eventId }).limit(1).get();
        if (event.data[0] && event.data[0].marketTaskRequired !== true) { processing[key] = { success: false, code: "V3_MARKET_TASK_MISSING" }; continue; }
      }
      if (!matchesFundDomain(task, formal) || task.domain !== "V3" || task.kind !== kind || task.eventId !== receipt.eventId
        || !["PENDING", "DONE"].includes(task.status)) {
        throw Object.assign(new Error("V3_TASK_INVALID"), { code: "V3_TASK_INVALID" });
      }
      matched = true;
      const result = await handler(args);
      if (task.status === "PENDING") {
        await db.collection("v3EconomicTasks").where(scope)
          .update({ data: { status: "DONE", completedAt: db.serverDate(), updatedAt: db.serverDate() } });
        const checked = await db.collection("v3EconomicTasks").where({ _id: taskId }).limit(1).get();
        if (!matchesFundDomain(checked.data[0], formal) || checked.data[0].status !== "DONE" || checked.data[0].domain !== "V3"
          || checked.data[0].kind !== kind || checked.data[0].eventId !== receipt.eventId) throw Object.assign(new Error("V3_TASK_UPDATE_FAILED"), { code: "V3_TASK_UPDATE_FAILED" });
      }
      processing[key] = { success: true, result };
    }
    catch (error) {
      const code = String(error && error.code || "PROCESSING_FAILED");
      processing[key] = { success: false, code: /^[A-Z0-9_]{1,80}$/.test(code) ? code : "PROCESSING_FAILED" };
      if (!matched) { processing[key].failureRecorded = false; continue; }
      try {
        const audit = await db.collection("v3EconomicTasks").where(scope)
          .update({ data: { attempts: command.inc(1), lastErrorCode: processing[key].code, lastAttemptAt: db.serverDate(), updatedAt: db.serverDate() } });
        processing[key].failureRecorded = !!(audit.stats && audit.stats.updated === 1);
      } catch (_) { processing[key].failureRecorded = false; }
    }
  }
  return { receipt, processing, economicProcessingComplete: Object.values(processing).every((item) => item.success) };
}

async function getAdminStatus(context) {
  const result = await adminIdentity.isAdmin(db, context);
  return { isAdmin: result.isAdmin };
}

async function getDashboardStats(context) {
  await requireAdmin(context);
  const lowStockThreshold = await getLowStockThreshold();
  const results = await Promise.all([
    db.collection("products").count(),
    db.collection("products").where({ enabled: true }).count(),
    db.collection("products").where({ stock: command.lte(lowStockThreshold) }).count(),
    db.collection(ORDERS).count(),
    db.collection(ORDERS).where({ economicDomain: "V3", status: ORDER_STATUS.PENDING_PAYMENT }).count(),
    db.collection(ORDERS).where({ economicDomain: "V3", status: ORDER_STATUS.PAID }).count(),
    db.collection(ORDERS).where({ economicDomain: "V3", status: ORDER_STATUS.PAYMENT_REVIEW }).count()
  ]);
  return {
    productCount: results[0].total,
    enabledProductCount: results[1].total,
    lowStockProductCount: results[2].total,
    orderCount: results[3].total,
    actionableOrderDomain: "V3",
    pendingPaymentCount: results[4].total,
    paidCount: results[5].total,
    paymentReviewCount: results[6].total,
    lowStockThreshold
  };
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formalPayment = isFormalPaymentRuntime(process.env, context);
  const formalOrder = isFormalOrderRuntime(process.env, context);
  const formal = formalPayment || formalOrder;
  if (!test && !formal) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用订单管理服务");
  try {
    const params = getParams(event);
    if ((test || formalOrder) && ["listV3AfterSalesNotes", "addV3AfterSalesNote"].includes(params.action)) {
      return success(await manageV3AfterSales(params, context, formalOrder));
    }
    if (formal) {
      if (formalOrder && params.action === "registerUnpaidAcceptance") {
        const identity = await requireAdmin(context);
        return success(await require("./unpaid-acceptance").registerUnpaidAcceptance({ db, operator: identity.uid || identity.openId, runtimeContext: context }));
      }
      if (formalOrder && params.action === "listOrders") return success(await listOrders(params, context, true));
      if (formalPayment && params.action === "uploadPaymentQr") return success(await uploadPaymentQr(params, context, true));
      if (formalPayment && params.action === "confirmFormalPayment") return success(await confirmPayment(params, context, true));
      if (formalPayment && params.action === "rejectFormalPaymentDeclaration") return success(await rejectPaymentDeclaration(params, context, true));
      if (formalOrder && params.action === "shipOrder") return success(await shipOrder(params, context, true));
      if (formalOrder && params.action === "processV3DueReceipt") return success(await processV3DueReceipt(params, context, true));
      if (params.action === "getOrder") return success(await getOrder(params, context, { formal, formalPayment, formalOrder }));
      return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    let data;
    switch (params.action) {
      case "getAdminStatus":
        data = await getAdminStatus(context);
        break;
      case "listOrders":
        if (params.historyOnly === true) return failure("INVALID_REQUEST", "当前环境未开放历史订单查询");
        data = await listOrders(params, context);
        break;
      case "getOrder":
        data = await getOrder(params, context);
        break;
      case "confirmPayment":
        data = await confirmPayment(params, context);
        break;
      case "rejectPaymentDeclaration":
        data = await rejectPaymentDeclaration(params, context);
        break;
      case "approveRefund":
      case "rejectRefund":
      case "confirmRefunded":
        data = await rejectUnconfirmedRefundAction(params, context);
        break;
      case "uploadPaymentQr":
        data = await uploadPaymentQr(params, context);
        break;
      case "shipOrder":
        data = await shipOrder(params, context);
        break;
      case "processV3DueReceipt":
        data = await processV3DueReceipt(params, context);
        break;
      case "listPendingV3Tasks":
        data = await listPendingV3Tasks(params, context);
        break;
      case "getDashboardStats":
        data = await getDashboardStats(context);
        break;
      default:
        return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) {
      return failure(error.code, error.message);
    }
    if (error.code === "TRANSACTION_BUSY" || error.code === "TRANSACTION_CONFLICT") {
      return failure(error.code, "操作繁忙，请稍后重试");
    }
    if (error.code === "V3_RECEIPT_PACKAGE_INVALID") {
      return failure(error.code, "订单套餐快照不符合 V3 规则，未确认收货，请联系管理员核对");
    }
    if (error.code === "V3_REFERRAL_CYCLE") {
      return failure("V3_REFERRAL_CYCLE", "推荐关系存在循环，请核对会员邀请码后重试");
    }
    if (error.code === "V3_REFERRAL_MEMBER_INVALID") {
      return failure(error.code, "会员身份凭证或生效时间异常，未确认收货，请联系管理员核对");
    }
    if (formal) console.error("adminOrderApi formal request failed");
    else console.error("adminOrderApi failed", error);
    return failure("INTERNAL_ERROR", "订单管理服务暂不可用，请稍后重试");
  }
};
