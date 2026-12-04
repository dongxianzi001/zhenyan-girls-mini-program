const { isTestRuntime } = require("./_shared/test-runtime");
const { isFormalOrderRuntime } = require("./_shared/v3-formal-order-runtime");
const { createHash } = require("crypto");
const { simulatedWeeklyPostingStatuses } = require("./_shared/v3-weekly-posted-status");
const { previewSimulatedPeer } = require("./_shared/v3-simulated-peer-preview");
const { validSimulatedNationalRun } = require("./_shared/v3-national-simulated-proof");
const cloud = require("wx-server-sdk");
const { resolveWechatOpenId, assertWechatUserIdentity } = require("./_shared/wechat-identity");
const { createWithdrawRequest, releaseWithdraw, createFormalWithdrawRequest, isFormalWalletRuntime,
  readFormalWithdrawRules } = require("./_shared/withdraw-service");
const { manageBankCards, bankCardReference, resolveBankCard } = require("./formal-bank-cards");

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
  const result = await db.collection(USERS).where({ openid: currentOpenid }).limit(2).get();
  if (result.data.length > 1) throw business("USER_IDENTITY_AMBIGUOUS", "用户身份存在重复记录，请联系管理员");
  const user = result.data[0];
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
  const withdrawPage = page(input.withdrawPage, 1);
  const withdrawPageSize = 10;
  const wallet = await findOne(db.collection(WALLETS), { userId: user._id });
  // The existing wallet predates the V3 economic domain and may contain test funds.
  // It remains available only as historical evidence, never as a V3 balance.
  const currentWallet = walletView(null);
  // V2 settings are historical; V3 withdrawals remain closed until their source is verified.
  const currentRules = { enabled: false, minimumAmountFen: 10000, maximumAmountFen: 0 };
  const [withdrawalCount, withdrawalResult] = await Promise.all([
    db.collection(WITHDRAW_REQUESTS).where({ userId: user._id }).count(),
    db.collection(WITHDRAW_REQUESTS).where({ userId: user._id }).orderBy("createdAt", "desc").orderBy("_id", "desc").skip((withdrawPage - 1) * withdrawPageSize).limit(withdrawPageSize).get()
  ]);
  const withdrawalPagination = { withdrawPage, withdrawPageSize, withdrawalTotal: withdrawalCount.total };
  if (!wallet) {
    return Object.assign({ wallet: currentWallet, historicalWallet: null, records: [], withdrawals: withdrawalResult.data.map(withdrawView), rules: currentRules, page: currentPage, pageSize, total: 0 }, withdrawalPagination);
  }
  const [recordCount, recordResult] = await Promise.all([
    db.collection(WALLET_RECORDS).where({ walletId: wallet._id }).count(),
    db.collection(WALLET_RECORDS).where({ walletId: wallet._id }).orderBy("createdAt", "desc").orderBy("_id", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  return Object.assign({
    wallet: currentWallet,
    historicalWallet: walletView(wallet),
    records: recordResult.data.map(recordView),
    withdrawals: withdrawalResult.data.map(withdrawView),
    rules: currentRules,
    page: currentPage,
    pageSize,
    total: recordCount.total
  }, withdrawalPagination);
}

async function getMyFormalWallet(input, withdrawalReleased) {
  const { pendingRewardFen, rewardSource } = require("./formal-wallet-display");
  const user = await currentUser();
  const memberId = `V3_MEMBER:${user._id}`;
  const walletId = `V3_FORMAL_WALLET:${memberId}`;
  const domain = { domain: "V3", fundDomain: "FORMAL", isTestData: false, memberId };
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const withdrawPage = page(input.withdrawPage, 1);
  const withdrawPageSize = 10;
  const [wallet, rules] = await Promise.all([
    findOne(db.collection("v3FormalWallets"), { _id: walletId }),
    readFormalWithdrawRules(db.collection("systemSettings"))
  ]);
  if (wallet && (wallet.userId !== user._id || Object.entries(domain).some(([key, value]) => wallet[key] !== value)
    || !Number.isSafeInteger(wallet.availableBalanceFen) || wallet.availableBalanceFen < 0
    || !Number.isSafeInteger(wallet.frozenBalanceFen) || wallet.frozenBalanceFen < 0)) {
    throw business("V3_FORMAL_WALLET_INVALID", "正式钱包记录异常");
  }
  rules.enabled = withdrawalReleased && rules.enabled && user.participantStatus !== "INACTIVE";
  const entryFilter = { ...domain, walletId };
  const creditsOnly = input.rewardCreditsOnly === true;
  if (creditsOnly) entryFilter.type = "REWARD_CREDIT";
  const entryQuery = () => db.collection("v3FormalWalletEntries").where(entryFilter);
  const requestQuery = () => db.collection("v3FormalWithdrawRequests").where({ ...domain, walletId, userId: user._id });
  const pendingId = input.clientRequestId;
  const matchedRequest = !creditsOnly && typeof pendingId === "string" && /^[A-Za-z0-9_-]{8,50}$/.test(pendingId)
    ? findOne(db.collection("v3FormalWithdrawRequests"), { ...domain, walletId, userId: user._id,
      _id: `V3_FORMAL_WITHDRAW:${memberId}:${pendingId}` })
    : Promise.resolve(null);
  const readPage = (query, number, size) => query.orderBy("createdAt", "desc").orderBy("_id", "desc")
    .skip((number - 1) * size).limit(size).get();
  const [entryCount, entryResult, requestCount, requestResult, recoveredRequest] = await Promise.all([
    entryQuery().count(), readPage(entryQuery(), currentPage, pageSize),
    creditsOnly ? { total: 0 } : requestQuery().count(),
    creditsOnly ? { data: [] } : readPage(requestQuery(), withdrawPage, withdrawPageSize), matchedRequest
  ]);
  const pending = input.includePending === true ? await pendingRewardFen(db, memberId).catch(() => null) : undefined;
  const records = await Promise.all(entryResult.data.map(async (entry) => ({ ...recordView({ ...entry,
    recordType: entry.type === "REWARD_CREDIT" ? "REWARD_SETTLE" : entry.type,
    direction: ["REWARD_CREDIT", "WITHDRAW_RELEASE"].includes(entry.type) ? "IN" : "OUT" }),
    ...(entry.type === "REWARD_CREDIT" ? { rewardType: entry.rewardType || "",
      ...(input.includeRewardSource === true ? await rewardSource(db, entry).catch(() => ({})) : {}) } : {}),
    ...(["WITHDRAW_FREEZE", "WITHDRAW_RELEASE", "WITHDRAW_COMPLETE"].includes(entry.type) && typeof entry.requestId === "string"
      && entry.requestId.startsWith(`V3_FORMAL_WITHDRAW:${memberId}:`) ? { withdrawRequestId: entry.requestId } : {})
  })));
  return {
    formalMode: true, wallet: walletView(wallet), rules,
    ...(pending !== undefined ? { pendingRewardFen: pending } : {}),
    ...(creditsOnly ? { rewardCreditsOnly: true } : {}),
    records,
    withdrawals: requestResult.data.map(withdrawView),
    ...(recoveredRequest ? { recoveredRequest: { status: recoveredRequest.status } } : {}),
    page: currentPage, pageSize, total: entryCount.total,
    withdrawPage, withdrawPageSize, withdrawalTotal: requestCount.total
  };
}

// Simulation records are not wallet balances and never grant withdrawal rights.
async function getMySimulatedRewards(input) {
  const user = await currentUser();
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const collection = db.collection("v3SimulatedWeeklyPosted").where({ domain: "V3", fundDomain: "TEST_SIMULATION",
    isTestData: true, status: "SIMULATED_POSTED", beneficiaryMemberId: `V3_MEMBER:${user._id}` });
  const [count, records] = await Promise.all([
    collection.count(), collection.orderBy("_id", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  const statuses = await simulatedWeeklyPostingStatuses(db, records.data);
  return { list: records.data.map((row, index) => ({ _id: createHash("sha256").update(row._id).digest("hex"),
    type: row.type, amountFen: row.amountFen, settlementDate: row.settlementDate, simulationStatus: statuses[index] })),
    page: currentPage, pageSize, total: count.total };
}

async function getMySimulatedPeerRewards(input, runtimeContext) {
  const user = await currentUser();
  const currentPage = page(input.page, 1);
  const pageSize = Math.min(page(input.pageSize, 20), MAX_PAGE_SIZE);
  const collection = db.collection("v3SimulatedPeerRewards").where({ domain: "V3", fundDomain: "TEST_SIMULATION",
    isTestData: true, status: "SIMULATED_POSTED", type: "PEER", beneficiaryMemberId: `V3_MEMBER:${user._id}` });
  const [count, records] = await Promise.all([
    collection.count(), collection.orderBy("_id", "desc").skip((currentPage - 1) * pageSize).limit(pageSize).get()
  ]);
  const list = [];
  // Limit concurrent historical grade/source lookups without making a single
  // broken source hide the rest of a member's simulation records.
  for (let i = 0; i < records.data.length; i += 4) {
    const part = await Promise.all(records.data.slice(i, i + 4).map(async (row) => {
      let sourceStatus = "UNVERIFIED";
      try {
        if (typeof row.sourceTeamId === "string" && row._id === `V3_SIM_PEER:${createHash("sha256").update(row.sourceTeamId).digest("hex")}`) {
          const proof = await previewSimulatedPeer({ db, postedId: row.sourceTeamId, runtimeContext });
          if (proof.eligible === true && proof.sourceTeamId === row.sourceTeamId && proof.beneficiaryMemberId === row.beneficiaryMemberId
            && proof.subordinateMemberId === row.subordinateMemberId && proof.level === row.level && proof.month === row.month
            && proof.amountFen === row.amountFen && proof.ruleVersion === row.ruleVersion) sourceStatus = "VERIFIED";
        }
      } catch (error) {
        if (!/^V3_[A-Z0-9_]+$/.test(String(error && error.code || ""))) throw error;
      }
      return { _id: createHash("sha256").update(row._id).digest("hex"), month: row.month, amountFen: row.amountFen, sourceStatus };
    }));
    list.push(...part);
  }
  return { list,
    page: currentPage, pageSize, total: count.total };
}

async function getMySimulatedNationalReward(input) {
  const user = await currentUser();
  const month = String(input.month || "").trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw business("INVALID_MONTH", "请选择有效月份");
  const record = await findOne(db.collection("v3SimulatedNationalRuns"), { _id: `V3_SIM_NATIONAL:${month}` });
  if (!record) return { month, status: "NOT_RECORDED" };
  if (!validSimulatedNationalRun(record, month)) {
    throw business("V3_N_POST_INCONSISTENT", "模拟分红记录异常，请联系管理员");
  }
  const item = record.result.allocations.find((row) => row.memberId === `V3_MEMBER:${user._id}`);
  if (!item) return { month, status: "NO_ALLOCATION" };
  return { month, status: "COMPLETE", poolAFen: item.poolAFen, poolBFen: item.poolBFen, totalFen: item.totalFen };
}

async function applyWithdraw(input, formal = false) {
  const user = await currentUser();
  const createRequest = formal ? createFormalWithdrawRequest : createWithdrawRequest;
  return createRequest({
    db,
    userId: user._id,
    amountFen: input.amountFen,
    accountInfo: input.accountInfo,
    ...(formal ? { accountReference: bankCardReference(input), resolveAccount: resolveBankCard } : {}),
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

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const withdrawalReleased = isFormalWalletRuntime(process.env, context);
  const formal = withdrawalReleased || isFormalOrderRuntime(process.env, context);
  if (!test && !formal) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用结算服务");
  try {
    const input = params(event);
    if (formal) {
      if (input.action === "getMyWallet") return success(await getMyFormalWallet(input, withdrawalReleased));
      if (input.action === "getMyHistoricalWallet") return success(await getMyWallet(input));
      if (["listBankCards", "saveBankCard", "removeBankCard"].includes(input.action)) {
        return success(await manageBankCards(db, await currentUser(), input.action, input));
      }
      if (input.action === "applyWithdraw") {
        if (!withdrawalReleased) return failure("WITHDRAW_DISABLED", "结算申请暂未开放");
        if (!(await readFormalWithdrawRules(db.collection("systemSettings"))).enabled) {
          return failure("WITHDRAW_DISABLED", "结算申请暂未开放");
        }
        return success(await applyWithdraw(input, true));
      }
      return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    if (input.action === "getMyWallet") return success(await getMyWallet(input));
    if (input.action === "getMySimulatedRewards") return success(await getMySimulatedRewards(input));
    if (input.action === "getMySimulatedPeerRewards") return success(await getMySimulatedPeerRewards(input, context));
    if (input.action === "getMySimulatedNationalReward") return success(await getMySimulatedNationalReward(input));
    if (input.action === "applyWithdraw") return success(await applyWithdraw(input));
    if (input.action === "cancelWithdraw") return failure("LEGACY_WITHDRAW_READ_ONLY", "历史结算申请仅供查询");
    return failure("INVALID_REQUEST", "不支持的请求类型");
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    if (formal) console.error("walletApi formal request failed");
    else console.error("walletApi failed", error && error.message);
    return failure("INTERNAL_ERROR", "奖励结算服务暂时不可用，请稍后重试");
  }
};
