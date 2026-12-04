// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const { isFormalOrderRuntime, matchesFundDomain } = require("./v3-formal-order-runtime");
const { validFormalPaymentEvidence } = require("./v3-formal-payment");

const COLLECTION = "v3DirectRecruitQualifications";
const BASELINE = "V3-BUSINESS-BASELINE-20261031-REV2";
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(tx, collection, id) { return (await tx.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null; }
function validDate(value) { return value instanceof Date && Number.isFinite(value.getTime()); }

// Facts are keyed by the buyer; an earlier qualifying event can replace a later
// one when asynchronous tasks are retried out of order.
async function recordV3DirectRecruit({ db, eventId, runtimeContext = {}, formal = false }) {
  if (formal ? !isFormalOrderRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (typeof eventId !== "string" || !eventId.startsWith("ORDER_RECEIVED:") || eventId.length <= 15) fail("V3_RECRUIT_SOURCE_INVALID");
  const fund = formal ? { fundDomain: "FORMAL", isTestData: false } : {};
  const execute = async (tx) => {
    const event = await find(tx, "v3EconomicEvents", eventId);
    if (!event || event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || event.baseline !== BASELINE
      || !matchesFundDomain(event, formal)
      || eventId !== `ORDER_RECEIVED:${event.orderId}` || !Array.isArray(event.ancestorMemberIds)
      || !validDate(event.receivedAt) || typeof event.buyerUserId !== "string"
      || event.buyerMemberId !== `V3_MEMBER:${event.buyerUserId}`) fail("V3_RECRUIT_SOURCE_INVALID");
    const order = await find(tx, "orders", event.orderId);
    if (!order || order.economicDomain !== "V3" || order.businessBaseline !== BASELINE || order.status !== "RECEIVED"
      || !matchesFundDomain(order, formal)
      || order.buyerUserId !== event.buyerUserId || order.buyerMemberId !== event.buyerMemberId
      || !order.paymentReview || order.paymentReview.status !== "CONFIRMED" || !validDate(order.receivedAt)
      || order.receivedAt.getTime() !== event.receivedAt.getTime() || order.packageCode !== event.packageCode
      || order.goodsAmountFen !== event.amountFen || order.payAmountFen !== event.amountFen || order.freightFen !== 0
      || !validDate(order.paidAt) || !validDate(order.shippedAt) || order.paidAt > order.shippedAt
      || !isValidReceiptEvidence({ order, event })) fail("V3_RECRUIT_SOURCE_INVALID");
    if (formal) {
      const payment = await find(tx, "v3FormalPaymentEvidence", `V3_FORMAL_PAYMENT:${event.orderId}`);
      if (!validFormalPaymentEvidence(order, payment) || payment.confirmedAt > order.shippedAt) fail("V3_RECRUIT_SOURCE_INVALID");
    }
    const known = isKnownPackageOrder(order, event);
    const configured = !known && isConfiguredPackageOrder(order, event);
    const fixedQualifies = event.packageCode === "PRINCIPAL" || event.packageCode === "PARTNER";
    if ((!known && !configured) || !event.performanceConfigSnapshot
      || typeof event.performanceConfigSnapshot.directRecruitEligible !== "boolean"
      || (formal && order.performanceConfigSnapshot?.directRecruitEligible !== event.performanceConfigSnapshot.directRecruitEligible)
      || (known && event.performanceConfigSnapshot.directRecruitEligible !== fixedQualifies)) fail("V3_RECRUIT_ELIGIBILITY_UNCONFIRMED");
    const qualifies = event.performanceConfigSnapshot.directRecruitEligible;
    if (!qualifies || !event.ancestorMemberIds.length) return { recorded: false, reason: qualifies ? "NO_REFERRER" : "PACKAGE_NOT_ELIGIBLE" };
    const parentId = event.ancestorMemberIds[0];
    const buyer = await find(tx, "v3EconomicMembers", event.buyerMemberId);
    const parent = await find(tx, "v3EconomicMembers", parentId);
    const relation = await find(tx, "v3ReferralRelations", `V3_RELATION:${event.buyerMemberId}`);
    if (!buyer || buyer.domain !== "V3" || buyer.userId !== event.buyerUserId || buyer.referrerMemberId !== parentId
      || !parent || parent.domain !== "V3" || typeof parent.userId !== "string" || parentId !== `V3_MEMBER:${parent.userId}`
      || parentId === event.buyerMemberId || !relation || relation.domain !== "V3" || relation.memberId !== event.buyerMemberId
      || relation.referrerMemberId !== parentId) fail("V3_RECRUIT_RELATION_INVALID");
    if (formal && (!matchesFundDomain(relation, true) || !validDate(relation.boundAt)
      || (relation.boundAt > event.receivedAt && relation.sourceOrderId !== event.orderId))) {
      fail("V3_RECRUIT_RELATION_INVALID");
    }
    for (const member of [buyer, parent]) {
      if (formal && !matchesFundDomain(member, true)) fail("V3_RECRUIT_RELATION_INVALID");
      const proof = await find(tx, "v3InitialMemberIdentities", `INITIAL_MEMBER:${member.userId}`);
      if (!proof || proof.domain !== "V3" || proof.userId !== member.userId || proof.memberId !== member._id
        || (formal && !matchesFundDomain(proof, true))
        || proof.type !== "INITIAL_MEMBER" || proof.level !== "MEMBER" || !validDate(proof.createdAt)
        || !validDate(proof.effectiveAt) || proof.effectiveAt.getTime() > event.receivedAt.getTime()) fail("V3_RECRUIT_RELATION_INVALID");
    }
    const id = `V3_RECRUIT:${event.buyerMemberId}`;
    const existing = await find(tx, COLLECTION, id);
    if (existing && (existing.domain !== "V3" || existing.memberId !== event.buyerMemberId || existing.referrerMemberId !== parentId
      || !matchesFundDomain(existing, formal)
      || !validDate(existing.receivedAt) || typeof existing.eventId !== "string")) fail("V3_RECRUIT_SOURCE_INCONSISTENT");
    if (existing && (existing.receivedAt.getTime() < event.receivedAt.getTime()
      || (existing.receivedAt.getTime() === event.receivedAt.getTime() && existing.eventId <= eventId))) {
      return { recorded: false, reason: "ALREADY_QUALIFIED" };
    }
    const fact = { ...fund, domain: "V3", memberId: event.buyerMemberId, referrerMemberId: parentId, eventId,
      orderId: event.orderId, packageCode: event.packageCode, receivedAt: event.receivedAt, updatedAt: db.serverDate() };
    if (existing) {
      const updated = await tx.collection(COLLECTION).doc(id).update({ data: fact });
      if (updated?.stats && updated.stats.updated !== 1) fail("V3_RECRUIT_SOURCE_INCONSISTENT");
    } else await tx.collection(COLLECTION).add({ data: Object.assign({ _id: id, createdAt: db.serverDate() }, fact) });
    return { recorded: true, correctedEarlierEvent: !!existing };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-direct-recruit" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-direct-recruit-recheck" });
  }
  return result.result || result;
}
module.exports = { COLLECTION, recordV3DirectRecruit };
