// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { getV3AncestorIds } = require("./v3-referral-chain");
const { runTransactionWithRetry } = require("./transaction-retry");
const { matchesFundDomain } = require("./v3-formal-order-runtime");

function referralFundScope(db, formal) {
  // Older V3 TEST records may not carry simulation flags.
  return formal ? { fundDomain: "FORMAL", isTestData: false }
    : { fundDomain: db.command.nin(["FORMAL"]), isTestData: db.command.nin([false]) };
}

function fail(code, message) { const error = new Error(message); error.code = code; error.isBusinessError = true; throw error; }
async function rows(tx, name, query, limit = 1) {
  return (await tx.collection(name).where(query).limit(limit).get()).data;
}
async function memberForUser(tx, user, formal = false) {
  const memberId = `V3_MEMBER:${user._id}`;
  const member = (await rows(tx, "v3EconomicMembers", { _id: memberId }))[0];
  const proof = (await rows(tx, "v3InitialMemberIdentities", { _id: `INITIAL_MEMBER:${user._id}` }))[0];
  if (!matchesFundDomain(member, formal) || !matchesFundDomain(proof, formal)
    || (formal && (user.isTestData === true || user.fundDomain === "TEST_SIMULATION"))
    || member.domain !== "V3" || member.userId !== user._id || proof.domain !== "V3"
    || proof.memberId !== memberId || proof.userId !== user._id || proof.type !== "INITIAL_MEMBER"
    || proof.level !== "MEMBER" || !proof.createdAt || !proof.effectiveAt) {
    fail("V3_MEMBER_NOT_READY", "双方需先完成V3会员初始化");
  }
  return member;
}

async function receivedReferralBlock(db, source, buyer, candidate, formal) {
  const result = await source.collection("orders").where({
    ...referralFundScope(db, formal), economicDomain: "V3", buyerMemberId: buyer._id, status: "RECEIVED"
  }).orderBy("receivedAt", "asc").orderBy("_id", "asc").limit(1).get();
  const receipt = result.data[0];
  if (!receipt) return null;
  if (candidate) return "RECEIPT_REVIEW_REQUIRED";
  if (formal) {
    const event = (await rows(source, "v3EconomicEvents", { _id: `ORDER_RECEIVED:${receipt._id}` }))[0];
    const receivedAt = receipt.receivedAt instanceof Date && receipt.receivedAt.getTime();
    if (!Number.isFinite(receivedAt) || !matchesFundDomain(event, true)
      || event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || event.orderId !== receipt._id
      || event.buyerMemberId !== buyer._id || event.buyerUserId !== buyer.userId
      || !(event.receivedAt instanceof Date) || event.receivedAt.getTime() !== receivedAt
      || !Array.isArray(event.ancestorMemberIds) || event.ancestorMemberIds.length > 0) return "RECEIPT_REVIEW_REQUIRED";
  }
  return "RECEIVED_UNBOUND";
}

// openid comes exclusively from WXContext, never from the client event.
async function setV3ReferralCandidate({
  db, openid, inviteCode, preserveExisting = false, formal = false, verifyOnly = false, expectedReferrerUserId
}) {
  const fund = formal ? { fundDomain: "FORMAL", isTestData: false } : {};
  const check = async (tx) => {
    const users = await rows(tx, "users", { openid }, 2);
    if (users.length !== 1) fail("USER_IDENTITY_AMBIGUOUS", "当前用户身份不可唯一确认");
    const user = users[0];
    if (user.status !== "active") fail("PARTICIPANT_INACTIVE", "当前账号不能建立推荐关系");
    const inviters = await rows(tx, "users", { inviteCode }, 2);
    if (inviters.length !== 1) fail("REFERRAL_INVITE_INVALID", "邀请码无效或存在重复");
    const inviter = inviters[0];
    if (inviter.status !== "active") fail("REFERRAL_INVITE_INACTIVE", "该推荐人不可用");
    if (inviter._id === user._id) fail("REFERRAL_SELF_NOT_ALLOWED", "不能使用自己的邀请码");
    if (expectedReferrerUserId !== undefined && expectedReferrerUserId !== inviter._id) {
      fail("REFERRAL_INVITE_CHANGED", "邀请码对应的会员已变化，请重新验证");
    }
    const buyer = await memberForUser(tx, user, formal);
    const parent = await memberForUser(tx, inviter, formal);
    const relationId = `V3_RELATION:${buyer._id}`;
    const relation = (await rows(tx, "v3ReferralRelations", { _id: relationId }))[0];
    if (Boolean(buyer.referrerMemberId) !== Boolean(relation)
      || (relation && (!matchesFundDomain(relation, formal) || relation.domain !== "V3"
        || relation.memberId !== buyer._id || relation.referrerMemberId !== buyer.referrerMemberId))) {
      fail("V3_REFERRAL_INCONSISTENT", "推荐记录异常，请联系平台核对");
    }
    if (relation) fail("REFERRAL_ALREADY_BOUND", "推荐关系已绑定，不能修改");
    const id = `V3_CANDIDATE:${buyer._id}`;
    const existing = (await rows(tx, "v3ReferralCandidates", { _id: id }))[0];
    const received = await receivedReferralBlock(db, tx, buyer, existing, formal);
    if (received === "RECEIPT_REVIEW_REQUIRED") fail("REFERRAL_RECEIPT_REVIEW_REQUIRED", "已收货但推荐记录需要核对，请联系客服");
    if (received) fail("INVITE_WINDOW_CLOSED", "首次收货时没有推荐记录。若曾提前提交邀请码，请联系客服核对");
    const chain = await getV3AncestorIds(tx, parent._id, formal);
    if (chain.includes(buyer._id)) fail("V3_REFERRAL_CYCLE", "不能建立循环推荐关系");
    const visited = new Set([buyer._id]);
    let next = parent;
    while (next) {
      if (visited.has(next._id)) fail("V3_REFERRAL_CYCLE", "候选推荐关系会形成循环");
      if (visited.size > 100) fail("V3_REFERRAL_DEPTH_EXCEEDED", "推荐链需要核对");
      visited.add(next._id);
      let id = next.referrerMemberId;
      if (!id) {
        const pending = (await rows(tx, "v3ReferralCandidates", { _id: `V3_CANDIDATE:${next._id}` }))[0];
        if (pending && (!matchesFundDomain(pending, formal) || pending.domain !== "V3" || pending.memberId !== next._id))
          fail("V3_REFERRAL_CANDIDATE_INVALID", "候选推荐记录需要核对");
        id = pending?.referrerMemberId;
      }
      if (!id) break;
      if (visited.has(id)) fail("V3_REFERRAL_CYCLE", "候选推荐关系会形成循环");
      next = (await rows(tx, "v3EconomicMembers", { _id: id }))[0];
      if (!matchesFundDomain(next, formal) || next.domain !== "V3") fail("V3_REFERRAL_MEMBER_INVALID", "推荐会员记录需要核对");
    }
    if (existing && (!matchesFundDomain(existing, formal) || existing.domain !== "V3" || existing.memberId !== buyer._id)) fail("V3_REFERRAL_CANDIDATE_INVALID", "候选关系数据异常");
    const candidate = { referrerUserId: inviter._id, nickname: inviter.nickname || "微信用户",
      avatarUrl: inviter.avatarUrl || "", identityLevel: parent.identityLevel };
    if (verifyOnly) {
      if (!["MEMBER", "DISTRICT", "CITY", "PROVINCE"].includes(parent.identityLevel)) {
        fail("V3_REFERRAL_MEMBER_INVALID", "邀请人的会员等级暂无法核对");
      }
      return { candidate };
    }
    if (existing && preserveExisting) return { candidate: null, recorded: false, reason: "CANDIDATE_EXISTS" };
    if (existing?.referrerMemberId === parent._id) return { candidate };
    // Serialize candidate changes with the first receipt, including a receipt
    // that observes no candidate, so neither transaction can miss the other.
    // Touch the inspected path in stable order. Concurrent edits to intersecting
    // candidate chains must retry against the committed graph.
    for (const memberId of [...visited].sort()) {
      await tx.collection("v3EconomicMembers").doc(memberId).update({ data: { referralFenceAt: db.serverDate() } });
    }
    const data = { ...fund, domain: "V3", memberId: buyer._id, referrerMemberId: parent._id, updatedAt: db.serverDate() };
    if (existing) await tx.collection("v3ReferralCandidates").doc(id).update({ data });
    else await tx.collection("v3ReferralCandidates").add({ data: { _id: id, ...data, createdAt: db.serverDate() } });
    return { candidate };
  };
  if (verifyOnly) return check(db);
  const result = await runTransactionWithRetry(db, check, { step: "v3-referral-candidate" });
  return result.result || result;
}

module.exports = { memberForUser, referralFundScope, receivedReferralBlock, setV3ReferralCandidate };
