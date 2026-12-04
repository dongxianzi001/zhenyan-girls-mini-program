const { legacyScope, legacyWhere } = require("./legacy-commerce-scope");
const cloud = require("wx-server-sdk");
const { ORDER_STATUS, canTransition } = require("./constants");
const adminIdentity = require("./adminIdentity");
const { bindReferralIfEligible, bindReferralInTransaction } = require("./referral");
const { releaseTransactionNo } = require("./_shared/payment-transaction");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const ORDERS = "orders";
const USERS = "users";
const SETTINGS = "systemSettings";
const AUDIT_LOGS = "adminAuditLogs";
const MAX_PAGE_SIZE = 50;
const command = db.command;
const DEFAULT_LOW_STOCK_THRESHOLD = 5;
const PAYMENT_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const CLOSE_BATCH_SIZE = 50;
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

function decodePaymentQr(params) {
  const raw = String(params.fileBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
  const mimeType = String(params.mimeType || "").toLowerCase();
  const extensions = { "image/jpeg": "jpg", "image/png": "png" };
  if (!raw || !extensions[mimeType]) {
    throw createBusinessError("INVALID_PAYMENT_QR", "仅支持 JPG 或 PNG 格式的付款二维码");
  }
  const fileContent = Buffer.from(raw, "base64");
  if (!fileContent.length || fileContent.length > 5 * 1024 * 1024) {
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
  const result = await db.collection(ORDERS).where(legacyWhere(db, { _id: orderId })).limit(1).get();
  const order = result.data[0];
  if (!order) {
    throw createBusinessError("ORDER_NOT_FOUND", "订单不存在");
  }
  return order;
}

async function getTransactionOrder(transaction, orderId) {
  const result = await transaction.collection(ORDERS).where(legacyWhere(db, { _id: orderId })).limit(1).get();
  const order = result.data[0];
  if (!order) throw createBusinessError("ORDER_NOT_FOUND", "订单不存在");
  return order;
}

async function getUserIdByOpenid(openid) {
  const result = await db.collection(USERS).where({ openid }).limit(1).get();
  return result.data[0] && result.data[0]._id;
}

async function getTransactionUserByOpenid(transaction, openid) {
  const result = await transaction.collection(USERS).where({ openid }).limit(1).get();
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
    operationReason: String(details.reason || details.remark || details.refundReview && details.refundReview.remark || "").slice(0, 300),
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
    if (!buyer || buyer.participantStatus === "INACTIVE") {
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
  if (order.status !== ORDER_STATUS.PENDING_PAYMENT || !order.createdAt) {
    return false;
  }
  const createdAt = new Date(order.createdAt).getTime();
  return Number.isFinite(createdAt) && Date.now() >= createdAt + PAYMENT_TIMEOUT_MS;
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

async function transitionOrder(identity, order, expectedStatus, nextStatus, action, fields) {
  const current = order;
  if (current.status !== expectedStatus || !canTransition(current.status, nextStatus)) {
    throw createBusinessError("INVALID_ORDER_STATUS", "当前订单状态不允许此操作");
  }
  const previousOrder = {
    _id: current._id,
    orderNo: current.orderNo,
    status: current.status
  };
  const updateResult = await db.collection(ORDERS)
    .where(legacyWhere(db, { _id: current._id, status: expectedStatus }))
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

async function transitionOrderWithAudit(identity, order, expectedStatus, nextStatus, action, fields) {
  const current = order;
  const previousOrder = { _id: current._id, orderNo: current.orderNo, status: current.status };
  await db.runTransaction(async (transaction) => {
    const latest = await getTransactionOrder(transaction, current._id);
    if (latest.status !== expectedStatus || !canTransition(latest.status, nextStatus)) {
      throw createBusinessError("INVALID_ORDER_STATUS", "当前订单状态不允许此操作");
    }
    const data = replaceWholeObjects(Object.assign({}, fields || {}, { status: nextStatus, updatedAt: db.serverDate() }));
    if (expectedStatus === ORDER_STATUS.PAYMENT_REVIEW && nextStatus === ORDER_STATUS.PENDING_PAYMENT) {
      await releaseTransactionNo(transaction, db, {
        transactionNo: latest.thirdPartyTransactionNoNormalized,
        orderId: latest._id,
        reason: data.paymentReview && data.paymentReview.reason
      });
      data.thirdPartyTransactionNoNormalized = "";
      data.paymentDeclarationHistory = (Array.isArray(latest.paymentDeclarationHistory) ? latest.paymentDeclarationHistory : []).concat([latest.paymentDeclaration]).filter(Boolean).slice(-20);
      data.paymentDeclaration = null;
    }
    await transaction.collection(ORDERS).doc(current._id).update({ data });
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
    status: order.status,
    createdAt: order.createdAt,
    totalQuantity: order.totalQuantity,
    payAmountFen: order.payAmountFen,
    receiverName: address.receiverName || "",
    maskedPhone: maskPhone(address.phone),
    items: (order.items || []).map((item) => ({
      productId: item.productId,
      name: item.name,
      quantity: item.quantity
    }))
  };
}

function buildOrderQuery(params) {
  const status = String(params.status || "").trim();
  const keyword = String(params.keyword || "").trim();
  if (keyword.length > 100) {
    throw createBusinessError("INVALID_REQUEST", "搜索关键词过长");
  }
  const baseQuery = {};
  if (status) {
    if (!Object.prototype.hasOwnProperty.call(ORDER_STATUS, status)) {
      throw createBusinessError("INVALID_ORDER_STATUS", "订单状态无效");
    }
    baseQuery.status = status;
  } else {
    baseQuery.status = command.neq(ORDER_STATUS.CLOSED);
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

async function listOrders(params, context) {
  await requireAdmin(context);
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_PAGE_SIZE);
  const { query, status } = buildOrderQuery(params);
  const collection = db.collection(ORDERS).where(legacyWhere(db, query));
  const [countResult, listResult] = await Promise.all([
    collection.count(),
    collection.orderBy("createdAt", "desc").skip((page - 1) * pageSize).limit(pageSize).get()
  ]);
  return {
    list: listResult.data.map(toListItem),
    page,
    pageSize,
    total: countResult.total,
    hasMore: page * pageSize < countResult.total
  };
}

async function getOrder(params, context) {
  await requireAdmin(context);
  return { order: await getOrderById(getOrderId(params.orderId)) };
}

async function closePendingOrder(orderId, reason, identity, timeoutOnly) {
  const result = await db.runTransaction(async (transaction) => {
    const order = await getTransactionOrder(transaction, orderId);
    if (order.status === ORDER_STATUS.CLOSED) return { order, alreadyClosed: true };
    if (order.status !== ORDER_STATUS.PENDING_PAYMENT || !canTransition(order.status, ORDER_STATUS.CLOSED)) {
      if (timeoutOnly) return { order, skipped: true };
      throw createBusinessError("INVALID_ORDER_STATUS", "仅待付款订单可关闭");
    }
    if (timeoutOnly && !isExpiredPendingOrder(order)) return { order, skipped: true };
    const operator = identity.uid || identity.openId || "";
    await transaction.collection(ORDERS).doc(orderId).update({ data: {
      status: ORDER_STATUS.CLOSED,
      closedAt: db.serverDate(),
      closedReason: timeoutOnly ? "PAYMENT_TIMEOUT" : "ADMIN_CLOSED",
      closedRemark: reason,
      closedBy: operator,
      closedByAdminUid: identity.uid || "",
      closedByAdminOpenId: identity.openId || "",
      updatedAt: db.serverDate()
    } });
    await writeOrderAudit(transaction, identity, timeoutOnly ? "ORDER_PAYMENT_TIMEOUT" : "ORDER_ADMIN_CLOSED", order, ORDER_STATUS.CLOSED, { reason });
    return { order, closed: true };
  });
  return result && Object.prototype.hasOwnProperty.call(result, "result") ? result.result : result;
}

async function closeOrder(params, context) {
  const identity = await requireAdmin(context);
  const reason = normalizeText(params.reason, 300, "关闭原因");
  const result = await closePendingOrder(getOrderId(params.orderId), reason, identity, false);
  return { order: await getOrderById(getOrderId(params.orderId)), alreadyClosed: result.alreadyClosed === true };
}

function timedOutOrderQuery() {
  return { status: ORDER_STATUS.PENDING_PAYMENT, createdAt: command.lte(new Date(Date.now() - PAYMENT_TIMEOUT_MS)) };
}

async function previewTimedOutOrders(params, context) {
  await requireAdmin(context);
  const count = await db.collection(ORDERS).where(legacyWhere(db, timedOutOrderQuery())).count();
  return { count: count.total || 0, minimumAgeHours: 24 };
}

async function closeTimedOutOrders(params, context) {
  const identity = await requireAdmin(context);
  if (params.confirmed !== true) throw createBusinessError("CONFIRMATION_REQUIRED", "请先确认批量关闭超时待付款订单");
  const batch = await db.collection(ORDERS).where(legacyWhere(db, timedOutOrderQuery())).orderBy("createdAt", "desc").limit(CLOSE_BATCH_SIZE).get();
  let closed = 0;
  for (const order of batch.data) {
    const result = await closePendingOrder(order._id, "待付款超过24小时", identity, true);
    if (result.closed) closed += 1;
  }
  const remaining = await db.collection(ORDERS).where(legacyWhere(db, timedOutOrderQuery())).count();
  return { closed, remaining: remaining.total || 0, batchLimit: CLOSE_BATCH_SIZE };
}

async function confirmPayment(params, context) {
  const identity = await requireAdmin(context);
  const orderId = getOrderId(params.orderId);
  const result = await db.runTransaction(async (transaction) => {
    const order = await getTransactionOrder(transaction, orderId);
    if (order.status !== ORDER_STATUS.PAYMENT_REVIEW || !canTransition(order.status, ORDER_STATUS.PAID)) {
      throw createBusinessError("INVALID_ORDER_STATUS", "当前订单不允许确认到账");
    }
    const buyer = await getTransactionUserByOpenid(transaction, order.openid);
    if (!buyer || buyer.participantStatus === "INACTIVE") {
      throw createBusinessError("PARTICIPANT_INACTIVE", "已退出成员不能确认新的有效订单");
    }
    const userId = buyer._id;
    if (!userId) throw createBusinessError("USER_NOT_FOUND", "订单用户不存在");
    const referral = await bindReferralInTransaction({ db, transaction, userId, orderId: order._id, orderNo: order.orderNo });
    await transaction.collection(ORDERS).doc(order._id).update({
      data: {
        status: ORDER_STATUS.PAID,
        paidAt: db.serverDate(),
        paymentReview: command.set(Object.assign({}, order.paymentReview || {}, {
          status: "CONFIRMED",
          confirmedBy: identity.uid || identity.openId || "",
          confirmedAt: db.serverDate(),
          message: "运营人员已确认第三方到账"
        })),
        updatedAt: db.serverDate()
      }
    });
    await writeOrderAudit(transaction, identity, "PAYMENT_CONFIRMED", order, ORDER_STATUS.PAID, { requestId: params.requestId });
    return { previousOrder: order, referral };
  });
  const data = result.result || result;
  const updated = await getOrderById(orderId);
  logStatusChange(data.previousOrder, ORDER_STATUS.PAID, "confirmPayment");
  logAdminAction(identity, data.previousOrder, ORDER_STATUS.PAID, "confirmPayment");
  return { order: updated, referral: data.referral };
}

async function rejectPaymentDeclaration(params, context) {
  const identity = await requireAdmin(context);
  const order = await getOrderById(getOrderId(params.orderId));
  const reason = normalizeText(params.reason, 300, "退回原因");
  const updated = await transitionOrderWithAudit(
    identity,
    order,
    ORDER_STATUS.PAYMENT_REVIEW,
    ORDER_STATUS.PENDING_PAYMENT,
    "PAYMENT_RETURNED",
    { paymentReview: Object.assign({}, order.paymentReview || {}, { status: "REJECTED", reason, reviewedBy: identity.uid || identity.openId || "", reviewedAt: db.serverDate() }) }
  );
  return { order: updated };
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

async function uploadPaymentQr(params, context) {
  const identity = await requireAdmin(context);
  const image = decodePaymentQr(params);
  const cloudPath = `payment-qrs/${Date.now()}_${Math.random().toString(36).slice(2, 10)}.${image.extension}`;
  const uploaded = await cloud.uploadFile({ cloudPath, fileContent: image.fileContent });
  console.log("[payment-qr-upload]", JSON.stringify({ operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return { fileID: uploaded.fileID };
}

async function shipOrder(params, context) {
  const identity = await requireAdmin(context);
  const order = await getOrderById(getOrderId(params.orderId));
  const shippingInfo = normalizeShippingInfo(params);
  const updated = await transitionOrder(
    identity,
    order,
    ORDER_STATUS.PAID,
    ORDER_STATUS.SHIPPED,
    "shipOrder",
    {
      shippingInfo,
      shippedAt: db.serverDate()
    }
  );
  return { order: updated };
}

async function getAdminStatus(context) {
  const result = await adminIdentity.isAdmin(db, context);
  return { isAdmin: result.isAdmin };
}

async function getDashboardStats(context) {
  await requireAdmin(context);
  const lowStockThreshold = await getLowStockThreshold();
  const results = await Promise.all([
    db.collection("products").where(legacyScope(db)).count(),
    db.collection("products").where(legacyWhere(db, { enabled: true })).count(),
    db.collection("products").where(legacyWhere(db, { stock: command.lte(lowStockThreshold) })).count(),
    db.collection(ORDERS).where(legacyScope(db)).count(),
    db.collection(ORDERS).where(legacyWhere(db, { status: ORDER_STATUS.PENDING_PAYMENT })).count(),
    db.collection(ORDERS).where(legacyWhere(db, { status: ORDER_STATUS.PAID })).count()
  ]);
  return {
    productCount: results[0].total,
    enabledProductCount: results[1].total,
    lowStockProductCount: results[2].total,
    orderCount: results[3].total,
    pendingPaymentCount: results[4].total,
    paidCount: results[5].total,
    lowStockThreshold
  };
}

exports.main = async (event = {}, context = {}) => {
  try {
    const params = getParams(event);
    let data;
    switch (params.action) {
      case "getAdminStatus":
        data = await getAdminStatus(context);
        break;
      case "listOrders":
        data = await listOrders(params, context);
        break;
      case "getOrder":
        data = await getOrder(params, context);
        break;
      case "closeOrder":
        data = await closeOrder(params, context);
        break;
      case "previewTimedOutOrders":
        data = await previewTimedOutOrders(params, context);
        break;
      case "closeTimedOutOrders":
        data = await closeTimedOutOrders(params, context);
        break;
      case "confirmPayment":
        data = await confirmPayment(params, context);
        break;
      case "rejectPaymentDeclaration":
        data = await rejectPaymentDeclaration(params, context);
        break;
      case "approveRefund":
        data = await approveRefund(params, context);
        break;
      case "rejectRefund":
        data = await rejectRefund(params, context);
        break;
      case "confirmRefunded":
        data = await confirmRefunded(params, context);
        break;
      case "uploadPaymentQr":
        data = await uploadPaymentQr(params, context);
        break;
      case "shipOrder":
        data = await shipOrder(params, context);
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
    console.error("adminOrderApi failed", error);
    return failure("INTERNAL_ERROR", "订单管理服务暂不可用，请稍后重试");
  }
};
