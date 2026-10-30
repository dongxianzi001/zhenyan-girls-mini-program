const cloud = require("wx-server-sdk");
const { resolveWechatOpenId, assertWechatUserIdentity } = require("./_shared/wechat-identity");
const { createWithdrawRequest, readWithdrawRules, releaseWithdraw } = require("./_shared/withdraw-service");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const USERS = "users";
const WALLETS = "wallets";
const WALLET_RECORDS = "walletRecords";
const WITHDRAW_REQUESTS = "withdrawRequests";
const MAX_PAGE_SIZE = 50;

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }
function business(code, message) { const error = new Error(message); error.isBusinessError = true; error.code = code; return error; }
function params(event) { return event.data && typeof event.data === "object" ? Object.assign({}, event, event.data) : event; }
function page(value, fallback) { const number = Number(value); return Number.isInteger(number) && number > 0 ? number : fallback; }

function openid() {
  return resolveWechatOpenId(cloud, business);
}

async function findOne(collection, query) {
  const result = await collection.where(query).limit(1).get();
  return result.data[0] || null;
}

async function currentUser() {
  const currentOpenid = openid();
  const user = await findOne(db.collection(USERS), { openid: currentOpenid });
  if (!user) throw business("USER_NOT_FOUND", "用户资料不存在，请重新进入小程序后重试");
  return assertWechatUserIdentity(user, currentOpenid, business);
}

function walletView(wallet) {
  return wallet ? {
    _id: wallet._id,
    availableBalanceFen: Number(wallet.availableBalanceFen || 0),
    frozenBalanceFen: Number(wallet.frozenBalanceFen || 0),
    createdAt: wallet.createdAt,
    updatedAt: wallet.updatedAt
  } : { _id: "", availableBalanceFen: 0, frozenBalanceFen: 0, createdAt: null, updatedAt: null };
}

function recordView(record) {
  return {
    _id: record._id,
    recordType: record.recordType,
    direction: record.direction,
    amountFen: Number(record.amountFen || 0),
    beforeAvailableFen: Number(record.beforeAvailableFen || 0),
    afterAvailableFen: Number(record.afterAvailableFen || 0),
    beforeFrozenFen: Number(record.beforeFrozenFen || 0),
    afterFrozenFen: Number(record.afterFrozenFen || 0),
    description: record.description || "",
    createdAt: record.createdAt
  };
}

function maskBankCard(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits ? `**** **** **** ${digits.slice(-4)}` : "历史记录未登记";
}

function maskPhone(value) {
  const phone = String(value || "").trim();
  return /^1\d{10}$/.test(phone) ? `${phone.slice(0, 3)}****${phone.slice(-4)}` : "";
}

function withdrawView(request) {
  const account = request.accountInfoSnapshot || {};
  const bankCardNo = account.bankCardNo || account.account || "";
  return {
    _id: request._id,
    amountFen: Number(request.amountFen || 0),
    status: request.status,
    auditRemark: request.auditRemark || "",
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    reviewedAt: request.reviewedAt || null,
    paidAt: request.paidAt || null,
    externalPaidAt: request.externalPaidAt || request.paidAt || null,
    payeeName: account.payeeName || account.realName || "历史记录未登记",
    bankName: account.bankName || (account.method === "银行卡" ? "历史记录未登记" : account.method || "历史记录未登记"),
    bankCardMasked: maskBankCard(bankCardNo),
    phoneMasked: maskPhone(account.phone),
    rejectReason: request.status === "REJECTED" ? request.auditRemark || "未填写驳回原因" : ""
  };
}

async function getMyWallet(input) {
  const user = await currentUser();
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const [wallet, rules] = await Promise.all([
    findOne(db.collection(WALLETS), { userId: user._id }),
    readWithdrawRules(db.collection("systemSettings"))
  ]);
  if (!wallet) return { wallet: walletView(null), records: [], withdrawals: [], rules, page: currentPage, pageSize, total: 0 };
  const records = db.collection(WALLET_RECORDS).where({ walletId: wallet._id });
  const withdrawals = db.collection(WITHDRAW_REQUESTS).where({ userId: user._id });
  const [recordCount, recordResult, withdrawalResult] = await Promise.all([
    records.count(),
    records.orderBy("createdAt", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get(),
    withdrawals.orderBy("createdAt", "desc").limit(10).get()
  ]);
  return {
    wallet: walletView(wallet),
    records: recordResult.data.map(recordView),
    withdrawals: withdrawalResult.data.map(withdrawView),
    rules,
    page: currentPage,
    pageSize,
    total: recordCount.total
  };
}

async function applyWithdraw(input) {
  const user = await currentUser();
  return createWithdrawRequest({
    db,
    userId: user._id,
    amountFen: input.amountFen,
    accountInfo: input.accountInfo,
    applicationRemark: input.applicationRemark,
    clientRequestId: input.clientRequestId
  });
}

async function cancelWithdraw(input) {
  const user = await currentUser();
  const withdrawId = String(input.withdrawId || "").trim();
  if (!withdrawId) throw business("INVALID_REQUEST", "结算申请参数无效");
  const request = await findOne(db.collection(WITHDRAW_REQUESTS), { _id: withdrawId, userId: user._id });
  if (!request) throw business("WITHDRAW_NOT_FOUND", "结算申请不存在");
  return releaseWithdraw({ db, withdrawId, status: "CANCELLED", operator: "", remark: "", createAudit: null });
}

exports.main = async (event = {}) => {
  try {
    const input = params(event);
    if (input.action === "getMyWallet") return success(await getMyWallet(input));
    if (input.action === "applyWithdraw") return success(await applyWithdraw(input));
    if (input.action === "cancelWithdraw") return success(await cancelWithdraw(input));
    return failure("INVALID_REQUEST", "不支持的请求类型");
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    console.error("walletApi failed", error && error.message);
    return failure("INTERNAL_ERROR", "奖励结算服务暂时不可用，请稍后重试");
  }
};
