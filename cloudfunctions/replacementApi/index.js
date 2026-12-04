const { isTestRuntime } = require("./_shared/test-runtime");
const cloud = require("wx-server-sdk");
const { resolveWechatOpenId, assertWechatUserIdentity } = require("./_shared/wechat-identity");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const USERS = "users";
const RECORDS = "replacementRecords";
const MAX_PAGE_SIZE = 30;

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }
function business(code, message) { const error = new Error(message); error.isBusinessError = true; error.code = code; return error; }
function input(event) { return event.data && typeof event.data === "object" ? Object.assign({}, event, event.data) : event; }
function text(value) { return String(value || "").trim(); }
function page(value, fallback) { const result = Number(value); return Number.isInteger(result) && result > 0 ? result : fallback; }
function participantStatus(user) { return user && user.participantStatus === "INACTIVE" ? "INACTIVE" : "ACTIVE"; }

function getOpenid() {
  return resolveWechatOpenId(cloud, business);
}
async function findOne(collection, query) { const result = await collection.where(query).limit(1).get(); return result.data[0] || null; }
async function currentUser() {
  const currentOpenid = getOpenid();
  const user = await findOne(db.collection(USERS), { openid: currentOpenid });
  if (!user) throw business("USER_NOT_FOUND", "用户资料不存在，请重新进入小程序后重试");
  assertWechatUserIdentity(user, currentOpenid, business);
  if (participantStatus(user) === "INACTIVE") throw business("PARTICIPANT_INACTIVE", "已退出成员不能提交顶替申请");
  return user;
}
function publicUser(user) {
  return user && { _id: user._id, nickname: user.nickname || "微信用户", avatarUrl: user.avatarUrl || "", identityLevel: user.identityLevel || "MEMBER", participantStatus: participantStatus(user), inviteCode: user.inviteCode || "" };
}

async function getEligibleOriginalMembers() {
  const applicant = await currentUser();
  const result = await db.collection(USERS).where({ referrerUserId: applicant._id }).limit(MAX_PAGE_SIZE).get();
  return { list: result.data.filter((item) => participantStatus(item) === "ACTIVE").map(publicUser) };
}

async function lookupReplacementUser(params) {
  await currentUser();
  const keyword = text(params.keyword);
  if (!keyword) throw business("INVALID_REQUEST", "请输入新成员用户ID或邀请码");
  const byId = await findOne(db.collection(USERS), { _id: keyword });
  const user = byId || await findOne(db.collection(USERS), { inviteCode: keyword.toUpperCase() });
  if (!user) throw business("REPLACEMENT_USER_NOT_FOUND", "未找到该新成员，请确认其已注册小程序");
  return { user: publicUser(user), bound: Boolean(user.referrerUserId) };
}

async function submitReplacementRequest(params) {
  const applicant = await currentUser();
  const originalUserId = text(params.originalUserId);
  const replacementUserId = text(params.replacementUserId);
  const reason = text(params.reason);
  const remark = text(params.remark).slice(0, 300);
  const idempotencyKey = text(params.clientRequestId) || `REPLACEMENT:${applicant._id}:${originalUserId}:${replacementUserId}`;
  if (!originalUserId || !replacementUserId || !reason) throw business("INVALID_REQUEST", "请完整填写顶替申请信息");
  const result = await db.runTransaction(async (transaction) => {
    const existing = await findOne(transaction.collection(RECORDS), { idempotencyKey });
    if (existing) return { record: existing, duplicated: true };
    const original = await findOne(transaction.collection(USERS), { _id: originalUserId });
    const replacement = await findOne(transaction.collection(USERS), { _id: replacementUserId });
    if (!original || !replacement) throw business("REPLACEMENT_USER_NOT_FOUND", "原成员或新成员不存在");
    if (original._id === replacement._id) throw business("REPLACEMENT_SAME_USER", "原成员与新成员不能是同一用户");
    if (original.referrerUserId !== applicant._id) throw business("REPLACEMENT_FORBIDDEN", "只能申请顶替自己的直属成员");
    if (participantStatus(original) !== "ACTIVE") throw business("ORIGINAL_NOT_ACTIVE", "原成员当前不是有效成员");
    if (replacement.referrerUserId) throw business("REPLACEMENT_ALREADY_BOUND", "新成员已有正式推荐关系，不能顶替");
    const pending = await findOne(transaction.collection(RECORDS), { replacementUserId, status: "PENDING" });
    if (pending) throw business("REPLACEMENT_PENDING_EXISTS", "新成员已有待审核顶替申请");
    const record = {
      applicantUserId: applicant._id,
      originalUserId,
      replacementUserId,
      referrerUserId: applicant._id,
      sourceOrderId: text(params.sourceOrderId),
      reason,
      remark,
      status: "PENDING",
      idempotencyKey,
      beforeSnapshot: { original: publicUser(original), replacement: publicUser(replacement) },
      afterSnapshot: null,
      reviewedAt: null,
      reviewedBy: "",
      reviewRemark: "",
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    };
    const added = await transaction.collection(RECORDS).add({ data: record });
    return { record: Object.assign({ _id: added._id }, record), duplicated: false };
  });
  return result.result || result;
}

async function listMyReplacementRequests(params) {
  const applicant = await currentUser();
  const current = page(params.page, 1);
  const pageSize = Math.min(page(params.pageSize, 10), MAX_PAGE_SIZE);
  const collection = db.collection(RECORDS).where({ applicantUserId: applicant._id });
  const [countResult, listResult] = await Promise.all([collection.count(), collection.orderBy("createdAt", "desc").skip((current - 1) * pageSize).limit(pageSize).get()]);
  return { list: listResult.data, page: current, pageSize, total: countResult.total };
}

exports.main = async (event = {}, context = {}) => {
  if (!isTestRuntime(process.env, context)) return { success: false, code: "TEST_ENVIRONMENT_REQUIRED", message: "仅允许指定测试环境" };
  try {
    const params = input(event);
    let data;
    if (params.action === "getEligibleOriginalMembers") data = await getEligibleOriginalMembers();
    else if (params.action === "lookupReplacementUser") data = await lookupReplacementUser(params);
    else if (params.action === "submitReplacementRequest") return failure("REPLACEMENT_POLICY_UNDECIDED", "人员顶替暂未开放");
    else if (params.action === "listMyReplacementRequests") data = await listMyReplacementRequests(params);
    else return failure("INVALID_REQUEST", "不支持的请求类型");
    return success(data);
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    console.error("replacementApi failed", error);
    return failure("INTERNAL_ERROR", "人员顶替服务暂不可用，请稍后重试");
  }
};
