const { createHash } = require("node:crypto");
const cloud = require("wx-server-sdk");
const { isTestRuntime } = require("./_shared/test-runtime");
const { resolveWechatOpenId } = require("./_shared/wechat-identity");
const { runTransactionWithRetry } = require("./_shared/transaction-retry");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const COLLECTION = "v3ExperienceSettlements";
const RULES = { enabled: true, minimumAmountFen: 10000, maximumAmountFen: 0 };
const EXPERIENCE_CREDIT_FEN = 20000;

function error(code, message) {
  return Object.assign(new Error(message), { code, experienceError: true });
}

async function readAccount(source, id) {
  const result = await source.collection(COLLECTION).where({ _id: id }).limit(1).get();
  const row = result.data[0];
  if (row && (row.domain !== "V3" || row.isTestData !== true || row.fundDomain !== "TEST_SIMULATION")) {
    throw error("EXPERIENCE_DOMAIN_MISMATCH", "体验账户来源异常");
  }
  return row;
}

function memberWallet(id, account, input) {
  const requests = account?.requests || [];
  const frozenBalanceFen = requests.reduce((sum, request) => sum + request.amountFen, 0);
  const createdAt = account?.createdAt || new Date();
  const credit = { _id: "experience-credit", rewardType: "DIRECT", recordType: "REWARD_SETTLE", amountFen: EXPERIENCE_CREDIT_FEN,
    direction: "IN", createdAt };
  const found = requests.find((request) => request._id === input.clientRequestId);
  return {
    experienceMode: true, isTestData: true, fundDomain: "TEST_SIMULATION", pendingRewardFen: 0,
    wallet: { _id: id, availableBalanceFen: EXPERIENCE_CREDIT_FEN - frozenBalanceFen, frozenBalanceFen }, rules: RULES,
    rewardCreditsOnly: input.rewardCreditsOnly === true,
    records: input.rewardCreditsOnly === true ? [credit] : requests.map((request) => ({ ...request,
      withdrawRequestId: request._id, recordType: "WITHDRAW_FREEZE", direction: "OUT" })).concat(credit),
    withdrawals: input.rewardCreditsOnly === true ? [] : requests,
    total: input.rewardCreditsOnly === true ? 1 : requests.length + 1,
    withdrawalTotal: input.rewardCreditsOnly === true ? 0 : requests.length,
    ...(found ? { recoveredRequest: { status: found.status } } : {})
  };
}

async function submit(id, input) {
  const { amountFen, clientRequestId } = input;
  if (!Number.isSafeInteger(amountFen) || amountFen < RULES.minimumAmountFen || amountFen > EXPERIENCE_CREDIT_FEN
    || typeof clientRequestId !== "string" || !/^[A-Za-z0-9_-]{8,50}$/.test(clientRequestId)) {
    throw error("EXPERIENCE_APPLY_INVALID", "请输入有效金额，最低申请额度为 ¥100.00");
  }
  const writeRequest = async (tx) => {
    const account = await readAccount(tx, id);
    const requests = account?.requests || [];
    const existing = requests.find((request) => request._id === clientRequestId);
    if (existing) {
      if (existing.amountFen !== amountFen) throw error("EXPERIENCE_REQUEST_CONFLICT", "该申请已提交，请查看结算记录");
      return { status: existing.status };
    }
    const available = EXPERIENCE_CREDIT_FEN - requests.reduce((sum, request) => sum + request.amountFen, 0);
    if (amountFen > available) throw error("EXPERIENCE_BALANCE_INSUFFICIENT", "申请金额超过可用体验额度");
    const request = { _id: clientRequestId, amountFen, status: "PENDING", createdAt: new Date(),
      bankName: "体验收款账户", bankCardMasked: "**** 0000" };
    const data = { domain: "V3", isTestData: true, fundDomain: "TEST_SIMULATION", createdAt: account?.createdAt || request.createdAt,
      requests: [request, ...requests] };
    const collection = tx.collection(COLLECTION);
    if (account) await collection.doc(id).update({ data });
    else await collection.add({ data: { _id: id, ...data } });
    return { status: request.status };
  };
  const options = { step: "experience-settlement" };
  let result;
  try {
    result = await runTransactionWithRetry(db, writeRequest, options);
  } catch (cause) {
    const details = [cause.code, cause.message, cause.errMsg].join(" ");
    if (!/duplicate|E11000/i.test(details)) throw cause;
    // A concurrent first submission may have created the fixed account ID.
    result = await runTransactionWithRetry(db, writeRequest, options);
  }
  return result?.result ?? result;
}

exports.main = async (event = {}, context = {}) => {
  if (!isTestRuntime(process.env, context)) return { success: false, code: "TEST_ENVIRONMENT_REQUIRED", message: "体验结算服务暂不可用" };
  try {
    const openid = resolveWechatOpenId(cloud, error);
    const id = createHash("sha256").update(`v3-experience-settlement:${openid}`).digest("hex");
    if (event.action === "getWallet") return { success: true, data: memberWallet(id, await readAccount(db, id), event) };
    if (event.action === "apply") return { success: true, data: await submit(id, event) };
    throw error("INVALID_REQUEST", "不支持的体验操作");
  } catch (cause) {
    return cause.experienceError ? { success: false, code: cause.code, message: cause.message }
      : { success: false, code: "EXPERIENCE_UNAVAILABLE", message: "体验结算暂不可用，请稍后重试" };
  }
};
