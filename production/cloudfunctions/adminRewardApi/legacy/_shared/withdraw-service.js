// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { findOne, walletError } = require("./wallet-service");
const { normalizeWithdrawRules } = require("./withdraw-rules");

const USERS = "users";
const WALLETS = "wallets";
const WALLET_RECORDS = "walletRecords";
const WITHDRAW_REQUESTS = "withdrawRequests";
const SETTINGS = "systemSettings";

function amountFen(value) {
  const result = Number(value);
  if (!Number.isInteger(result) || result <= 0) throw walletError("INVALID_WITHDRAW_AMOUNT", "结算申请金额必须为大于零的整数分");
  return result;
}

function requestId(value) {
  const result = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{8,50}$/.test(result)) throw walletError("INVALID_REQUEST", "结算申请标识无效");
  return result;
}

function withdrawId(userId, clientRequestId) {
  return `WITHDRAW:${userId}:${clientRequestId}`;
}

function normalizeAccountInfo(value) {
  const input = value && typeof value === "object" ? value : {};
  const payeeName = String(input.payeeName || input.realName || "").trim();
  const bankName = String(input.bankName || "").trim();
  const bankCardNo = String(input.bankCardNo || input.account || "").replace(/\s+/g, "").trim();
  const phone = String(input.phone || "").replace(/[\s-]+/g, "").trim();
  const bankBranch = String(input.bankBranch || "").trim();
  if (!payeeName || payeeName.length > 50) throw walletError("INVALID_PAYEE_NAME", "请填写50字以内的收款人姓名");
  if (!bankName || bankName.length > 80) throw walletError("INVALID_BANK_NAME", "请填写80字以内的开户银行");
  if (!/^\d{12,24}$/.test(bankCardNo)) throw walletError("INVALID_BANK_CARD", "请填写正确的银行卡号");
  if (!/^1\d{10}$/.test(phone)) throw walletError("INVALID_PHONE", "请填写正确的联系电话");
  if (bankBranch.length > 100) throw walletError("INVALID_BANK_BRANCH", "开户支行不能超过100字");
  return { method: "银行卡", payeeName, bankName, bankCardNo, phone, bankBranch };
}

function normalizeApplicationRemark(value) {
  const remark = String(value || "").trim();
  if (remark.length > 200) throw walletError("INVALID_REMARK", "备注不能超过200字");
  return remark;
}

function normalizeExternalPayment(value) {
  const input = value && typeof value === "object" ? value : {};
  const paymentMethod = String(input.paymentMethod || "").trim();
  const externalPaymentReference = String(input.externalPaymentReference || "").trim();
  const paidAt = new Date(input.externalPaidAt || "");
  if (!paymentMethod || paymentMethod.length > 30) throw walletError("INVALID_PAYMENT_METHOD", "请填写30字以内的打款方式");
  if (!Number.isFinite(paidAt.getTime())) throw walletError("INVALID_PAID_AT", "请选择实际打款时间");
  if (externalPaymentReference.length > 100) throw walletError("INVALID_PAYMENT_REFERENCE", "银行流水号不能超过100字");
  return { paymentMethod, externalPaymentReference, externalPaidAt: paidAt };
}

function normalizeRemark(value, required) {
  const remark = String(value || "").trim();
  if ((required && !remark) || remark.length > 200) throw walletError("INVALID_AUDIT_REMARK", required ? "请填写审核说明" : "审核说明不能超过200字");
  return remark;
}

async function readWithdrawRules(collection) {
  const setting = await findOne(collection, { key: "withdrawRules" });
  try {
    return normalizeWithdrawRules(setting && setting.value);
  } catch (error) {
    throw walletError("INVALID_WITHDRAW_RULES", "结算申请规则配置无效，请联系管理员");
  }
}

function assertAmountAllowed(value, rules) {
  if (!rules.enabled) throw walletError("WITHDRAW_DISABLED", "结算申请暂未开放");
  if (value < rules.minimumAmountFen) throw walletError("WITHDRAW_AMOUNT_TOO_SMALL", "申请金额未达到最低结算金额");
  if (rules.maximumAmountFen > 0 && value > rules.maximumAmountFen) throw walletError("WITHDRAW_AMOUNT_TOO_LARGE", "申请金额超过单笔结算限额");
}

function freezeKey(id) { return `WITHDRAW_FREEZE:${id}`; }
function releaseKey(id) { return `WITHDRAW_RELEASE:${id}`; }
function completeKey(id) { return `WITHDRAW_COMPLETE:${id}`; }

function recordData({ key, userId, wallet, recordType, direction, amount, beforeAvailableFen, afterAvailableFen, beforeFrozenFen, afterFrozenFen, sourceId, description, db }) {
  return {
    idempotencyKey: key,
    userId,
    walletId: wallet._id,
    recordType,
    direction,
    amountFen: amount,
    beforeAvailableFen,
    afterAvailableFen,
    beforeFrozenFen,
    afterFrozenFen,
    sourceType: "WITHDRAW_REQUEST",
    sourceId,
    description,
    createdAt: db.serverDate()
  };
}

async function createWithdrawRequest({ db, userId, amountFen: rawAmountFen, accountInfo, applicationRemark, clientRequestId }) {
  const amount = amountFen(rawAmountFen);
  const normalizedAccountInfo = normalizeAccountInfo(accountInfo);
  const normalizedApplicationRemark = normalizeApplicationRemark(applicationRemark);
  const normalizedRequestId = requestId(clientRequestId);
  const result = await db.runTransaction(async (transaction) => {
    const idempotencyKey = `WITHDRAW_REQUEST:${userId}:${normalizedRequestId}`;
    const existing = await findOne(transaction.collection(WITHDRAW_REQUESTS), { idempotencyKey });
    if (existing) return { created: false, request: existing };
    const rules = await readWithdrawRules(transaction.collection(SETTINGS));
    assertAmountAllowed(amount, rules);
    const user = await findOne(transaction.collection(USERS), { _id: userId });
    if (!user) throw walletError("USER_NOT_FOUND", "用户不存在");
    if (user.participantStatus === "INACTIVE") throw walletError("PARTICIPANT_INACTIVE", "当前账号已停止参与，不能提交新的结算申请");
    const wallet = await findOne(transaction.collection(WALLETS), { userId });
    const beforeAvailableFen = Number(wallet && wallet.availableBalanceFen || 0);
    const beforeFrozenFen = Number(wallet && wallet.frozenBalanceFen || 0);
    if (!wallet || beforeAvailableFen < amount) throw walletError("INSUFFICIENT_WALLET_BALANCE", "可申请结算金额不足");
    const id = withdrawId(userId, normalizedRequestId);
    const request = {
      _id: id,
      idempotencyKey,
      userId,
      amountFen: amount,
      status: "PENDING",
      accountInfoSnapshot: normalizedAccountInfo,
      applicationRemark: normalizedApplicationRemark,
      walletRecordIds: [],
      auditRemark: "",
      reviewedBy: "",
      reviewedAt: null,
      paidAt: null,
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    };
    await transaction.collection(WITHDRAW_REQUESTS).add({ data: request });
    const record = recordData({
      key: freezeKey(id), userId, wallet, recordType: "WITHDRAW_FREEZE", direction: "OUT", amount,
      beforeAvailableFen, afterAvailableFen: beforeAvailableFen - amount,
      beforeFrozenFen, afterFrozenFen: beforeFrozenFen + amount,
      sourceId: id, description: "结算申请额度冻结", db
    });
    const added = await transaction.collection(WALLET_RECORDS).add({ data: record });
    await transaction.collection(WALLETS).doc(wallet._id).update({ data: { availableBalanceFen: record.afterAvailableFen, frozenBalanceFen: record.afterFrozenFen, updatedAt: db.serverDate() } });
    await transaction.collection(WITHDRAW_REQUESTS).doc(id).update({ data: { walletRecordIds: [added._id] } });
    return { created: true, request: Object.assign({}, request, { walletRecordIds: [added._id] }), wallet: Object.assign({}, wallet, { availableBalanceFen: record.afterAvailableFen, frozenBalanceFen: record.afterFrozenFen }) };
  });
  return result.result || result;
}

async function startWithdrawReview({ db, withdrawId: id, operator, createAudit }) {
  const result = await db.runTransaction(async (transaction) => {
    const request = await findOne(transaction.collection(WITHDRAW_REQUESTS), { _id: id });
    if (!request) throw walletError("WITHDRAW_NOT_FOUND", "结算申请不存在");
    if (request.status !== "PENDING") return { created: false, request };
    const after = { status: "UNDER_REVIEW", reviewedBy: operator, reviewedAt: db.serverDate(), updatedAt: db.serverDate() };
    await transaction.collection(WITHDRAW_REQUESTS).doc(id).update({ data: after });
    if (createAudit) await transaction.collection("adminAuditLogs").add({ data: createAudit(request, Object.assign({}, request, after)) });
    return { created: true, request: Object.assign({}, request, after) };
  });
  return result.result || result;
}

async function approveWithdraw({ db, withdrawId: id, operator, remark, createAudit }) {
  const note = normalizeRemark(remark, false);
  const result = await db.runTransaction(async (transaction) => {
    const request = await findOne(transaction.collection(WITHDRAW_REQUESTS), { _id: id });
    if (!request) throw walletError("WITHDRAW_NOT_FOUND", "结算申请不存在");
    if (["APPROVED", "PAID"].includes(request.status)) return { created: false, request };
    if (request.status !== "UNDER_REVIEW") throw walletError("WITHDRAW_NOT_APPROVABLE", "当前结算申请不可审核通过");
    const after = { status: "APPROVED", auditRemark: note, reviewedBy: operator, reviewedAt: db.serverDate(), updatedAt: db.serverDate() };
    await transaction.collection(WITHDRAW_REQUESTS).doc(id).update({ data: after });
    if (createAudit) await transaction.collection("adminAuditLogs").add({ data: createAudit(request, Object.assign({}, request, after)) });
    return { created: true, request: Object.assign({}, request, after) };
  });
  return result.result || result;
}

async function releaseWithdraw({ db, withdrawId: id, status, operator, remark, createAudit }) {
  const note = normalizeRemark(remark, status === "REJECTED");
  const result = await db.runTransaction(async (transaction) => {
    const request = await findOne(transaction.collection(WITHDRAW_REQUESTS), { _id: id });
    if (!request) throw walletError("WITHDRAW_NOT_FOUND", "结算申请不存在");
    if (request.status === status) return { created: false, request };
    if (status === "REJECTED" && !["PENDING", "UNDER_REVIEW"].includes(request.status)) throw walletError("WITHDRAW_NOT_REJECTABLE", "当前结算申请不可驳回");
    if (status === "CANCELLED" && request.status !== "PENDING") throw walletError("WITHDRAW_NOT_CANCELLABLE", "当前结算申请不可取消");
    const wallet = await findOne(transaction.collection(WALLETS), { userId: request.userId });
    if (!wallet) throw walletError("WALLET_NOT_FOUND", "奖励账户不存在");
    const key = releaseKey(id);
    const existingRecord = await findOne(transaction.collection(WALLET_RECORDS), { idempotencyKey: key });
    if (existingRecord) return { created: false, request };
    const beforeAvailableFen = Number(wallet.availableBalanceFen || 0);
    const beforeFrozenFen = Number(wallet.frozenBalanceFen || 0);
    if (beforeFrozenFen < request.amountFen) throw walletError("WITHDRAW_FROZEN_BALANCE_INVALID", "冻结金额不足，无法释放");
    const record = recordData({
      key, userId: request.userId, wallet, recordType: "WITHDRAW_RELEASE", direction: "IN", amount: request.amountFen,
      beforeAvailableFen, afterAvailableFen: beforeAvailableFen + request.amountFen,
      beforeFrozenFen, afterFrozenFen: beforeFrozenFen - request.amountFen,
      sourceId: id, description: status === "REJECTED" ? "结算申请已驳回，冻结额度已释放" : "用户取消结算申请，冻结额度已释放", db
    });
    const added = await transaction.collection(WALLET_RECORDS).add({ data: record });
    const after = { status, auditRemark: note, reviewedBy: operator || request.reviewedBy || "", reviewedAt: status === "REJECTED" ? db.serverDate() : request.reviewedAt || null, updatedAt: db.serverDate(), walletRecordIds: (request.walletRecordIds || []).concat(added._id) };
    await transaction.collection(WALLETS).doc(wallet._id).update({ data: { availableBalanceFen: record.afterAvailableFen, frozenBalanceFen: record.afterFrozenFen, updatedAt: db.serverDate() } });
    await transaction.collection(WITHDRAW_REQUESTS).doc(id).update({ data: after });
    const next = Object.assign({}, request, after);
    if (createAudit) await transaction.collection("adminAuditLogs").add({ data: createAudit(request, next) });
    return { created: true, request: next, wallet: Object.assign({}, wallet, { availableBalanceFen: record.afterAvailableFen, frozenBalanceFen: record.afterFrozenFen }) };
  });
  return result.result || result;
}

async function completeWithdraw({ db, withdrawId: id, operator, remark, paymentInfo, createAudit }) {
  const note = normalizeRemark(remark, false);
  const externalPayment = normalizeExternalPayment(paymentInfo);
  const result = await db.runTransaction(async (transaction) => {
    const request = await findOne(transaction.collection(WITHDRAW_REQUESTS), { _id: id });
    if (!request) throw walletError("WITHDRAW_NOT_FOUND", "结算申请不存在");
    if (request.status === "PAID") return { created: false, request };
    if (request.status !== "APPROVED") throw walletError("WITHDRAW_NOT_PAYABLE", "当前结算申请不可确认打款");
    const wallet = await findOne(transaction.collection(WALLETS), { userId: request.userId });
    if (!wallet) throw walletError("WALLET_NOT_FOUND", "奖励账户不存在");
    const key = completeKey(id);
    const existingRecord = await findOne(transaction.collection(WALLET_RECORDS), { idempotencyKey: key });
    if (existingRecord) return { created: false, request };
    const beforeAvailableFen = Number(wallet.availableBalanceFen || 0);
    const beforeFrozenFen = Number(wallet.frozenBalanceFen || 0);
    if (beforeFrozenFen < request.amountFen) throw walletError("WITHDRAW_FROZEN_BALANCE_INVALID", "冻结金额不足，无法确认打款");
    const record = recordData({
      key, userId: request.userId, wallet, recordType: "WITHDRAW_COMPLETE", direction: "OUT", amount: request.amountFen,
      beforeAvailableFen, afterAvailableFen: beforeAvailableFen,
      beforeFrozenFen, afterFrozenFen: beforeFrozenFen - request.amountFen,
      sourceId: id, description: "外部打款已确认，结算完成", db
    });
    const added = await transaction.collection(WALLET_RECORDS).add({ data: record });
    const after = {
      status: "PAID",
      auditRemark: note,
      reviewedBy: operator,
      paidAt: db.serverDate(),
      externalPaidAt: externalPayment.externalPaidAt,
      externalPaymentMethod: externalPayment.paymentMethod,
      externalPaymentReference: externalPayment.externalPaymentReference,
      updatedAt: db.serverDate(),
      walletRecordIds: (request.walletRecordIds || []).concat(added._id)
    };
    await transaction.collection(WALLETS).doc(wallet._id).update({ data: { frozenBalanceFen: record.afterFrozenFen, updatedAt: db.serverDate() } });
    await transaction.collection(WITHDRAW_REQUESTS).doc(id).update({ data: after });
    const next = Object.assign({}, request, after);
    if (createAudit) await transaction.collection("adminAuditLogs").add({ data: createAudit(request, next) });
    return { created: true, request: next, wallet: Object.assign({}, wallet, { frozenBalanceFen: record.afterFrozenFen }) };
  });
  return result.result || result;
}

module.exports = {
  readWithdrawRules,
  createWithdrawRequest,
  startWithdrawReview,
  approveWithdraw,
  releaseWithdraw,
  completeWithdraw
};
