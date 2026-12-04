// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const { isFormalOrderRuntime, matchesFundDomain } = require("./v3-formal-order-runtime");
const { validFormalPaymentEvidence } = require("./v3-formal-payment");
const SOURCES = "v3LifetimePerformanceSources";
const CONTRIBUTIONS = "v3LifetimeContributions";
function fail(code) { const error = new Error(code); error.code = code; throw error; }
async function find(tx, name, id) { return (await tx.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal processor. The frozen ancestors belong to one receipt event.
async function recordV3LifetimePerformance({ db, eventId, runtimeContext = {}, formal = false }) {
  if (formal ? !isFormalOrderRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (typeof eventId !== "string" || !eventId.startsWith("ORDER_RECEIVED:") || eventId.length <= 15) fail("V3_L_SOURCE_INVALID");
  const fund = formal ? { fundDomain: "FORMAL", isTestData: false } : {};
  const execute = async (tx) => {
    const event = await find(tx, "v3EconomicEvents", eventId);
    if (!event || event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || eventId !== `ORDER_RECEIVED:${event.orderId}`
      || !matchesFundDomain(event, formal)
      || event.baseline !== "V3-BUSINESS-BASELINE-20261031-REV2" || !Array.isArray(event.ancestorMemberIds)
      || event.ancestorMemberIds.length > 100 || new Set(event.ancestorMemberIds).size !== event.ancestorMemberIds.length
      || event.ancestorMemberIds.includes(event.buyerMemberId)
      || event.ancestorMemberIds.some((id) => typeof id !== "string" || !id.trim() || id !== id.trim())) fail("V3_L_SOURCE_INVALID");
    const order = await find(tx, "orders", event.orderId);
    if (!order || order.economicDomain !== "V3" || order.status !== "RECEIVED" || order.businessBaseline !== event.baseline
      || !matchesFundDomain(order, formal)
      || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId
      || order.goodsAmountFen !== event.amountFen || order.payAmountFen !== event.amountFen
      || !order.paymentReview || order.paymentReview.status !== "CONFIRMED"
      || !(event.receivedAt instanceof Date) || !(order.receivedAt instanceof Date)
      || !Number.isFinite(event.receivedAt.getTime()) || event.receivedAt.getTime() !== order.receivedAt.getTime()
      || order.freightFen !== 0 || !(order.paidAt instanceof Date) || !Number.isFinite(order.paidAt.getTime())
      || !(order.shippedAt instanceof Date) || !Number.isFinite(order.shippedAt.getTime()) || order.paidAt > order.shippedAt
      || !isValidReceiptEvidence({ order, event })) fail("V3_L_SOURCE_INVALID");
    if (formal) {
      const payment = await find(tx, "v3FormalPaymentEvidence", `V3_FORMAL_PAYMENT:${event.orderId}`);
      if (!validFormalPaymentEvidence(order, payment) || payment.confirmedAt > order.shippedAt) fail("V3_L_SOURCE_INVALID");
    }
    const known = isKnownPackageOrder(order, event);
    const configured = !known && isConfiguredPackageOrder(order, event);
    if ((!known && !configured) || !event.performanceConfigSnapshot
      || typeof event.performanceConfigSnapshot.agentUpgradeEligible !== "boolean"
      || (formal && order.performanceConfigSnapshot?.agentUpgradeEligible !== event.performanceConfigSnapshot.agentUpgradeEligible)
      || (known && event.performanceConfigSnapshot.agentUpgradeEligible !== true)) fail("V3_L_ELIGIBILITY_UNCONFIRMED");
    const eligible = event.performanceConfigSnapshot.agentUpgradeEligible;
    const sourceId = `V3_L:${eventId}`;
    const existing = await find(tx, SOURCES, sourceId);
    if (existing && (existing.domain !== "V3" || existing.eventId !== eventId || existing.amountFen !== event.amountFen
      || !matchesFundDomain(existing, formal)
      || JSON.stringify(existing.ancestorMemberIds) !== JSON.stringify(event.ancestorMemberIds)
      || (configured && existing.eligible !== eligible) || (known && existing.eligible === false))) fail("V3_L_SOURCE_INCONSISTENT");
    for (const memberId of event.ancestorMemberIds) {
      const member = await find(tx, "v3EconomicMembers", memberId);
      if (!member || member.domain !== "V3" || typeof member.userId !== "string" || memberId !== `V3_MEMBER:${member.userId}`
        || (formal && !matchesFundDomain(member, true))
        || !Number.isSafeInteger(member.lifetimePerformanceFen) || member.lifetimePerformanceFen < 0) fail("V3_L_MEMBER_INVALID");
      const proof = await find(tx, "v3InitialMemberIdentities", `INITIAL_MEMBER:${member.userId}`);
      if (!proof || proof.domain !== "V3" || proof.userId !== member.userId || proof.memberId !== memberId
        || (formal && !matchesFundDomain(proof, true))
        || proof.type !== "INITIAL_MEMBER" || proof.level !== "MEMBER" || !(proof.createdAt instanceof Date)
        || !Number.isFinite(proof.createdAt.getTime()) || !(proof.effectiveAt instanceof Date)
        || !Number.isFinite(proof.effectiveAt.getTime()) || proof.effectiveAt.getTime() > event.receivedAt.getTime()) fail("V3_L_MEMBER_INVALID");
      const contributionId = `${sourceId}:${memberId}`;
      const contribution = await find(tx, CONTRIBUTIONS, contributionId);
      if (!eligible) {
        if (contribution) fail("V3_L_SOURCE_INCONSISTENT");
        continue;
      }
      if (existing) {
        if (!contribution || contribution.domain !== "V3" || contribution.eventId !== eventId
          || !matchesFundDomain(contribution, formal)
          || contribution.memberId !== memberId || contribution.amountFen !== event.amountFen) fail("V3_L_SOURCE_INCONSISTENT");
        continue;
      }
      if (contribution) fail("V3_L_SOURCE_INCONSISTENT");
      const total = member.lifetimePerformanceFen + event.amountFen;
      if (!Number.isSafeInteger(total)) fail("V3_L_AMOUNT_OVERFLOW");
      const updated = await tx.collection("v3EconomicMembers").doc(memberId).update({ data: { lifetimePerformanceFen: total, updatedAt: db.serverDate() } });
      if (updated?.stats && updated.stats.updated !== 1) fail("V3_L_MEMBER_INVALID");
      await tx.collection(CONTRIBUTIONS).add({ data: { ...fund, _id: contributionId, domain: "V3", eventId, memberId, amountFen: event.amountFen, receivedAt: event.receivedAt, createdAt: db.serverDate() } });
    }
    if (existing) return { created: false, reason: "ALREADY_PROCESSED" };
    await tx.collection(SOURCES).add({ data: { ...fund, _id: sourceId, domain: "V3", eventId, amountFen: event.amountFen,
      ancestorMemberIds: event.ancestorMemberIds, ...(configured ? { eligible } : {}), createdAt: db.serverDate() } });
    return { created: true, ancestorCount: eligible ? event.ancestorMemberIds.length : 0 };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-lifetime-performance" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-lifetime-performance-recheck" });
  }
  return result.result || result;
}
module.exports = { SOURCES, CONTRIBUTIONS, recordV3LifetimePerformance };
