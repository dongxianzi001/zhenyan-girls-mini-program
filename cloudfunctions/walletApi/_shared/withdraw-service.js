// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { findOne, walletError } = require("./wallet-service");
const { normalizeWithdrawRules } = require("./withdraw-rules");
const { runTransactionWithRetry } = require("./transaction-retry");
const { createHash } = require("node:crypto");
const { sealBankAccount } = require("./formal-bank-vault");

const USERS = "users";
const WALLETS = "wallets";
const WALLET_RECORDS = "walletRecords";
const WITHDRAW_REQUESTS = "withdrawRequests";
const SETTINGS = "systemSettings";
const FORMAL_PRODUCTION_ENV = "cloud1-d0gg4j781065160fc";

function isFormalWalletRuntime(runtimeEnv, runtimeContext) {
  if (runtimeEnv?.V3_FORMAL_WALLET_RELEASE !== "enabled") return false;
  const configured = [runtimeEnv.TCB_ENV, runtimeEnv.SCF_NAMESPACE].filter(Boolean);
  const reported = [runtimeContext?.namespace].filter(Boolean);
  return configured.length > 0 && configured.concat(reported).every((value) => value === FORMAL_PRODUCTION_ENV);
}

async function readFormalWithdrawRules(collection) {
  const row = await findOne(collection, { _id: "V3_FORMAL_WITHDRAW_RULES" });
  return {
    enabled: row?.domain === "V3" && row.fundDomain === "FORMAL" && row.isTestData === false && row.enabled === true,
    minimumAmountFen: 10000,
    maximumAmountFen: 0
  };
}

function amountFen(value) {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result <= 0) throw walletError("INVALID_WITHDRAW_AMOUNT", "结算申请金额必须为大于零的整数分");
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
  if (!Number.isSafeInteger(rules.minimumAmountFen) || rules.minimumAmountFen < 0
    || !Number.isSafeInteger(rules.maximumAmountFen) || rules.maximumAmountFen < 0) throw walletError("INVALID_WITHDRAW_RULES", "结算申请规则配置无效，请联系管理员");
  // REV2 sets an absolute floor of 100 yuan even if an older setting is lower.
  if (!Number.isSafeInteger(value) || value <= 0) throw walletError("INVALID_WITHDRAW_AMOUNT", "结算申请金额必须为大于零的整数分");
  if (value < Math.max(10000, rules.minimumAmountFen)) throw walletError("WITHDRAW_AMOUNT_TOO_SMALL", "申请金额未达到最低结算金额");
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
  throw walletError("WITHDRAW_SOURCE_UNVERIFIED", "提现暂未开放，等待奖励来源核验");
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

function validFormalBalanceMovement(entry, availableDelta, frozenDelta) {
  return !!entry && [entry.beforeAvailableFen, entry.afterAvailableFen, entry.beforeFrozenFen, entry.afterFrozenFen]
    .every((balance) => Number.isSafeInteger(balance) && balance >= 0)
    && entry.afterAvailableFen - entry.beforeAvailableFen === availableDelta
    && entry.afterFrozenFen - entry.beforeFrozenFen === frozenDelta;
}

// Internal formal-wallet path. userId must be resolved by the authenticated
// server entry point. Historical withdrawal entry points stay separate.
async function createFormalWithdrawRequest({ db, userId, amountFen: rawAmountFen, accountInfo, accountReference, resolveAccount, applicationRemark, clientRequestId }) {
  if (typeof userId !== "string" || !userId || userId.trim() !== userId || userId.includes(":")) {
    throw walletError("USER_NOT_FOUND", "用户不存在");
  }
  const amount = amountFen(rawAmountFen);
  const inlineAccount = accountReference ? null : normalizeAccountInfo(accountInfo);
  const remark = normalizeApplicationRemark(applicationRemark);
  const requestKey = requestId(clientRequestId);
  const memberId = `V3_MEMBER:${userId}`;
  const walletId = `V3_FORMAL_WALLET:${memberId}`;
  const id = `V3_FORMAL_WITHDRAW:${memberId}:${requestKey}`;
  const entryId = `V3_FORMAL_WITHDRAW_FREEZE:${id}`;
  const domain = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
  const ownedFormal = (row) => row && row.domain === domain.domain && row.fundDomain === domain.fundDomain
    && row.isTestData === false && row.userId === userId && row.memberId === memberId && row.walletId === walletId;

  const execute = async (tx) => {
    const requests = tx.collection("v3FormalWithdrawRequests");
    const entries = tx.collection("v3FormalWalletEntries");
    const existing = await findOne(requests, { _id: id });
    if (existing) {
      const entry = await findOne(entries, { _id: entryId });
      if (!ownedFormal(existing) || !ownedFormal(entry) || entry.type !== "WITHDRAW_FREEZE" || entry.requestId !== id
        || !Number.isSafeInteger(existing.amountFen) || existing.amountFen < 10000
        || entry.amountFen !== existing.amountFen || existing.freezeEntryId !== entryId
        || !validFormalBalanceMovement(entry, -existing.amountFen, existing.amountFen)) {
        throw walletError("V3_FORMAL_WITHDRAW_INCONSISTENT", "提现申请与冻结流水不一致");
      }
      const accountChanged = accountReference
        ? existing.bankCardReference?.id !== accountReference.id || existing.bankCardReference?.revision !== accountReference.revision
        : Object.keys(inlineAccount).some((key) => existing.accountInfoSnapshot?.[key] !== inlineAccount[key]);
      if (existing.amountFen !== amount || existing.applicationRemark !== remark || accountChanged) {
        throw walletError("V3_FORMAL_WITHDRAW_REQUEST_CONFLICT", "申请信息已变化，请重新提交");
      }
      return { created: false, requestId: id, status: existing.status };
    }
    const rules = await readFormalWithdrawRules(tx.collection(SETTINGS));
    assertAmountAllowed(amount, rules);
    const user = await findOne(tx.collection(USERS), { _id: userId });
    if (!user) throw walletError("USER_NOT_FOUND", "用户不存在");
    if (user.participantStatus === "INACTIVE") throw walletError("PARTICIPANT_INACTIVE", "当前账号不能提交新的提现申请");
    const wallets = tx.collection("v3FormalWallets");
    const wallet = await findOne(wallets, { _id: walletId });
    if (!wallet) throw walletError("INSUFFICIENT_WALLET_BALANCE", "可提现余额不足");
    if (!ownedFormal({ ...wallet, walletId })
      || !Number.isSafeInteger(wallet.availableBalanceFen) || wallet.availableBalanceFen < 0
      || !Number.isSafeInteger(wallet.frozenBalanceFen) || wallet.frozenBalanceFen < 0
      || !Number.isSafeInteger(wallet.frozenBalanceFen + amount)) {
      throw walletError("V3_FORMAL_WALLET_INVALID", "正式钱包记录异常");
    }
    if (wallet.availableBalanceFen < amount) throw walletError("INSUFFICIENT_WALLET_BALANCE", "可提现余额不足");
    if (await findOne(entries, { _id: entryId })) throw walletError("V3_FORMAL_WITHDRAW_INCONSISTENT", "提现申请缺失");
    const account = accountReference ? await resolveAccount(tx, userId, accountReference) : inlineAccount;
    // Lists use only the bank label and card tail. Full details are unsealed
    // by the assigned payment operator from the immutable application snapshot.
    const savedAccount = accountReference ? {
      accountInfoSnapshot: { method: account.method, bankName: account.bankName, bankCardNo: `**** ${account.bankCardNo.slice(-4)}` },
      bankCardReference: accountReference,
      accountInfoEncrypted: sealBankAccount(account, ["withdraw", userId, id])
    } : { accountInfoSnapshot: account };
    const at = db.serverDate();
    const availableBalanceFen = wallet.availableBalanceFen - amount;
    const frozenBalanceFen = wallet.frozenBalanceFen + amount;
    await requests.add({ data: { ...domain, _id: id, userId, memberId, walletId, amountFen: amount, status: "PENDING",
      ...savedAccount,
      applicationRemark: remark, freezeEntryId: entryId, createdAt: at, updatedAt: at } });
    await entries.add({ data: { ...domain, _id: entryId, userId, memberId, walletId, requestId: id, type: "WITHDRAW_FREEZE", amountFen: amount,
      beforeAvailableFen: wallet.availableBalanceFen, afterAvailableFen: availableBalanceFen,
      beforeFrozenFen: wallet.frozenBalanceFen, afterFrozenFen: frozenBalanceFen, createdAt: at } });
    const updated = await wallets.doc(walletId).update({ data: { availableBalanceFen, frozenBalanceFen, updatedAt: at } });
    if (updated?.stats && updated.stats.updated !== 1) throw walletError("V3_FORMAL_WALLET_INVALID", "正式钱包更新失败");
    return { created: true, requestId: id, status: "PENDING" };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-formal-withdraw-freeze" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error?.message || error?.errMsg || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-formal-withdraw-freeze-recheck" });
  }
  return result?.result ?? result;
}

const FORMAL_WITHDRAW_TRANSITIONS = {
  UNDER_REVIEW: ["PENDING"],
  APPROVED: ["UNDER_REVIEW"],
  REJECTED: ["PENDING", "UNDER_REVIEW"],
  PAYING: ["APPROVED"],
  PAID: ["PAYING", "PAYMENT_FAILED"],
  RETURNED: ["PAYMENT_FAILED"],
  PAYMENT_FAILED: ["PAYING"]
};

// The caller must resolve operator from a trusted server-side admin session.
// No action here contacts a bank or retries a failed transfer.
async function advanceFormalWithdraw({ db, withdrawId: id, status, operator, remark, paymentInfo }) {
  const allowed = typeof status === "string" && Object.prototype.hasOwnProperty.call(FORMAL_WITHDRAW_TRANSITIONS, status)
    && FORMAL_WITHDRAW_TRANSITIONS[status];
  if (!allowed || typeof operator !== "string" || !operator.trim() || operator.trim() !== operator
    || typeof id !== "string" || !id.startsWith("V3_FORMAL_WITHDRAW:V3_MEMBER:")) {
    throw walletError("INVALID_WITHDRAW_ACTION", "提现操作无效");
  }
  const releasing = status === "REJECTED" || status === "RETURNED";
  const note = normalizeRemark(remark, releasing || status === "PAYMENT_FAILED");
  const bankResultRef = status === "RETURNED" && typeof paymentInfo?.bankResultRef === "string" ? paymentInfo.bankResultRef.trim() : "";
  if (status === "RETURNED" && (paymentInfo?.bankResult !== "NO_DEBIT" || !bankResultRef || bankResultRef.length > 200))
    throw walletError("BANK_RESULT_REQUIRED", "请核实银行实际未扣款并登记银行核查凭据");
  const finalEntryType = releasing ? "WITHDRAW_RELEASE" : status === "PAID" ? "WITHDRAW_COMPLETE" : null;
  const finalEntryId = finalEntryType ? `V3_FORMAL_${finalEntryType}:${id}` : null;
  const payment = status === "PAID" ? normalizeExternalPayment(paymentInfo) : null;
  const evidenceRef = payment ? String(paymentInfo.evidenceRef || "").trim() : "";
  const externalPaidAmountFen = payment ? paymentInfo.externalPaidAmountFen : null;
  if (payment && (!payment.externalPaymentReference || !evidenceRef || evidenceRef.length > 200
    || !Number.isSafeInteger(externalPaidAmountFen) || externalPaidAmountFen <= 0
    || payment.externalPaidAt.getTime() > Date.now())) {
    throw walletError("INVALID_PAYMENT_EVIDENCE", "请填写有效的银行流水号、实际打款时间、实付金额和打款凭证编号");
  }
  const referenceId = payment ? `V3_FORMAL_PAYMENT_REF:${createHash("sha256").update(payment.externalPaymentReference).digest("hex")}` : "";
  const execute = async (tx) => {
    const requests = tx.collection("v3FormalWithdrawRequests");
    const request = await findOne(requests, { _id: id });
    if (!request) throw walletError("WITHDRAW_NOT_FOUND", "提现申请不存在");
    const { userId, memberId, walletId, amountFen: amount } = request;
    const scope = { domain: "V3", fundDomain: "FORMAL", isTestData: false, userId, memberId, walletId };
    const matchesScope = (row) => row && Object.entries(scope).every(([key, value]) => row[key] === value);
    const entries = tx.collection("v3FormalWalletEntries");
    const freezeId = `V3_FORMAL_WITHDRAW_FREEZE:${id}`;
    const freeze = await findOne(entries, { _id: freezeId });
    if (!userId || memberId !== `V3_MEMBER:${userId}` || walletId !== `V3_FORMAL_WALLET:${memberId}`
      || !id.startsWith(`V3_FORMAL_WITHDRAW:${memberId}:`) || !matchesScope(request)
      || !Number.isSafeInteger(amount) || amount < 10000 || request.freezeEntryId !== freezeId
      || !matchesScope(freeze) || freeze.type !== "WITHDRAW_FREEZE" || freeze.requestId !== id || freeze.amountFen !== amount
      || !validFormalBalanceMovement(freeze, -amount, amount)) {
      throw walletError("V3_FORMAL_WITHDRAW_INCONSISTENT", "提现申请与冻结流水不一致");
    }
    const audit = tx.collection("v3FormalWithdrawAudit");
    const auditId = `V3_FORMAL_WITHDRAW_AUDIT:${id}:${status}`;
    const previous = await findOne(audit, { _id: auditId });
    const refs = payment ? tx.collection("v3FormalWithdrawPaymentRefs") : null;
    const reference = payment ? await findOne(refs, { _id: referenceId }) : null;
    if (previous) {
      if (status === "RETURNED" && (previous.bankResultRef !== bankResultRef || previous.bankResult !== "NO_DEBIT"))
        throw walletError("V3_FORMAL_PAYMENT_CONFLICT", "银行核查凭据与原处理记录不一致");
      if (!matchesScope(previous) || previous.requestId !== id || previous.toStatus !== status || previous.amountFen !== amount
        || !allowed.includes(previous.fromStatus)) {
        throw walletError("V3_FORMAL_WITHDRAW_INCONSISTENT", "提现审核流水异常");
      }
      if (payment && (!matchesScope(reference) || reference.requestId !== id || previous.paymentReferenceId !== referenceId
        || request.status !== "PAID" || request.externalPaidAt?.getTime?.() !== payment.externalPaidAt.getTime()
        || externalPaidAmountFen !== amount || (request.externalPaidAmountFen !== undefined && request.externalPaidAmountFen !== externalPaidAmountFen)
        || (previous.externalPaidAmountFen !== undefined && previous.externalPaidAmountFen !== externalPaidAmountFen)
        || request.externalPaymentMethod !== payment.paymentMethod || request.evidenceRef !== evidenceRef)) {
        throw walletError("V3_FORMAL_PAYMENT_CONFLICT", "已登记的打款凭据与本次提交不一致");
      }
      if (finalEntryType) {
        const finalEntry = await findOne(entries, { _id: finalEntryId });
        const expectedIncrease = releasing ? amount : 0;
        if (request.status !== status || request.finalEntryId !== finalEntryId || !matchesScope(finalEntry)
          || finalEntry.type !== finalEntryType || finalEntry.requestId !== id || finalEntry.amountFen !== amount
          || !validFormalBalanceMovement(finalEntry, expectedIncrease, -amount)) {
          throw walletError("V3_FORMAL_WITHDRAW_INCONSISTENT", "提现终态与钱包流水不一致，请核对账本");
        }
      }
      return { changed: false, requestId: id, status: request.status };
    }
    if (!allowed.includes(request.status)) throw walletError("INVALID_WITHDRAW_STATUS", "当前状态不允许此操作");
    const at = db.serverDate();
    const after = { status, updatedAt: at };
    if (releasing || status === "PAYMENT_FAILED") after.auditRemark = note;
    if (status === "RETURNED") Object.assign(after, { bankResult: "NO_DEBIT", bankResultRef, bankCheckedBy: operator, bankCheckedAt: at });
    if (status === "PAYING") Object.assign(after, { payingBy: operator, payingAt: at });
    if (payment) {
      if (reference) throw walletError("V3_FORMAL_PAYMENT_CONFLICT", "银行流水号已登记");
      if (externalPaidAmountFen !== amount) throw walletError("V3_FORMAL_PAYMENT_AMOUNT_MISMATCH", "实付金额与申请金额不一致，请核对银行凭证");
      if (!(request.payingAt instanceof Date) || payment.externalPaidAt < request.payingAt) {
        throw walletError("INVALID_PAYMENT_EVIDENCE", "实际打款时间早于登记打款中的时间");
      }
      await refs.add({ data: { ...scope, _id: referenceId, requestId: id, createdAt: at } });
      Object.assign(after, { externalPaymentMethod: payment.paymentMethod,
        externalPaymentReference: payment.externalPaymentReference, externalPaidAt: payment.externalPaidAt,
        externalPaidAmountFen, evidenceRef, paidAt: at });
    }
    if (finalEntryType) {
      const wallets = tx.collection("v3FormalWallets");
      const wallet = await findOne(wallets, { _id: walletId });
      const available = wallet?.availableBalanceFen;
      const frozen = wallet?.frozenBalanceFen;
      const nextAvailable = releasing ? available + amount : available;
      if (!matchesScope(wallet && { ...wallet, walletId }) || !Number.isSafeInteger(available) || available < 0
        || !Number.isSafeInteger(frozen) || frozen < amount || !Number.isSafeInteger(nextAvailable)) {
        throw walletError("V3_FORMAL_WALLET_INVALID", "正式钱包冻结金额异常");
      }
      await entries.add({ data: { ...scope, _id: finalEntryId, requestId: id, type: finalEntryType, amountFen: amount,
        beforeAvailableFen: available, afterAvailableFen: nextAvailable, beforeFrozenFen: frozen,
        afterFrozenFen: frozen - amount, createdAt: at } });
      const result = await wallets.doc(walletId).update({ data: { availableBalanceFen: nextAvailable, frozenBalanceFen: frozen - amount, updatedAt: at } });
      if (result?.stats && result.stats.updated !== 1) throw walletError("V3_FORMAL_WALLET_INVALID", "正式钱包更新失败");
      after.finalEntryId = finalEntryId;
    }
    await audit.add({ data: { ...scope, _id: auditId, requestId: id, amountFen: amount, fromStatus: request.status,
      toStatus: status, operator, remark: note, paymentReferenceId: referenceId, createdAt: at,
      ...(payment ? { externalPaidAmountFen } : {}), ...(bankResultRef ? { bankResult: "NO_DEBIT", bankResultRef } : {}) } });
    const updated = await requests.doc(id).update({ data: after });
    if (updated?.stats && updated.stats.updated !== 1) throw walletError("V3_FORMAL_WITHDRAW_INCONSISTENT", "提现状态更新失败");
    return { changed: true, requestId: id, status };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-formal-withdraw-advance" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error?.message || error?.errMsg || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-formal-withdraw-advance-recheck" });
  }
  return result?.result ?? result;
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
  normalizeAccountInfo,
  readWithdrawRules,
  assertAmountAllowed,
  createWithdrawRequest,
  createFormalWithdrawRequest,
  isFormalWalletRuntime,
  readFormalWithdrawRules,
  advanceFormalWithdraw,
  startWithdrawReview,
  approveWithdraw,
  releaseWithdraw,
  completeWithdraw
};
