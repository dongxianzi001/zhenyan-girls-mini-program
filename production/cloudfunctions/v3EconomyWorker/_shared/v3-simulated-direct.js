// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { calculateDirectRewardFen, V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");
const { weeklySettlementDate } = require("./v3-weekly-period");
const { runTransactionWithRetry } = require("./transaction-retry");
const { isTestRuntime } = require("./test-runtime");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());

const SOURCES = "v3SimulatedDirectSources";
const REWARDS = "v3SimulatedDirectRewards";
function fail(code) { const error = new Error(code); error.code = code; throw error; }
async function find(tx, collection, id) {
  return (await tx.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null;
}

// TEST simulation only: this never writes to wallets or the formal reward ledger.
async function createSimulatedDirectReward({ db, eventId, runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (typeof eventId !== "string" || !eventId.startsWith("ORDER_RECEIVED:") || eventId.length <= "ORDER_RECEIVED:".length) fail("V3_DIRECT_SOURCE_INVALID");
  const execute = async (tx) => {
    const event = await find(tx, "v3EconomicEvents", eventId);
    if (!event || event._id !== eventId || event.domain !== "V3" || event.type !== "ORDER_RECEIVED"
      || eventId !== `ORDER_RECEIVED:${event.orderId}` || event.baseline !== "V3-BUSINESS-BASELINE-20261031-REV2"
      || !Array.isArray(event.ancestorMemberIds) || new Set(event.ancestorMemberIds).size !== event.ancestorMemberIds.length
      || event.ancestorMemberIds.some((id) => typeof id !== "string" || !id.trim() || id !== id.trim())
      || event.ancestorMemberIds.includes(event.buyerMemberId)) fail("V3_DIRECT_SOURCE_INVALID");
    const order = await find(tx, "orders", event.orderId);
    if (!order || order.economicDomain !== "V3" || order.status !== "RECEIVED" || order.buyerMemberId !== event.buyerMemberId
      || order.businessBaseline !== event.baseline || !order.paymentReview || order.paymentReview.status !== "CONFIRMED"
      || order.buyerUserId !== event.buyerUserId || order.goodsAmountFen !== event.amountFen || order.payAmountFen !== event.amountFen
      || order.freightFen !== 0 || !date(order.paidAt) || !date(order.shippedAt) || order.paidAt > order.shippedAt
      || !date(order.receivedAt) || !date(event.receivedAt) || order.receivedAt.getTime() !== event.receivedAt.getTime()
      || !isValidReceiptEvidence({ order, event })) fail("V3_DIRECT_SOURCE_INVALID");
    // Discounted, altered or additional products need a confirmed policy before processing.
    const known = isKnownPackageOrder(order, event);
    const configured = !known && isConfiguredPackageOrder(order, event);
    if ((!known && !configured) || !event.rewardConfigSnapshot
      || typeof event.rewardConfigSnapshot.directEligible !== "boolean"
      || (known && event.rewardConfigSnapshot.directEligible !== true)) fail("V3_DIRECT_ELIGIBILITY_UNCONFIRMED");
    const directEligible = event.rewardConfigSnapshot.directEligible;
    const settlementDate = weeklySettlementDate(event.receivedAt);
    const sourceId = `V3_SIM_DIRECT:${eventId}`;
    const beneficiary = directEligible ? event.ancestorMemberIds[0] || null : null;
    if (beneficiary) {
      const member = await find(tx, "v3EconomicMembers", beneficiary);
      if (!member || member.domain !== "V3" || typeof member.userId !== "string" || beneficiary !== `V3_MEMBER:${member.userId}`) fail("V3_DIRECT_BENEFICIARY_INVALID");
      const proof = await find(tx, "v3InitialMemberIdentities", `INITIAL_MEMBER:${member.userId}`);
      if (!proof || proof.domain !== "V3" || proof.userId !== member.userId || proof.memberId !== beneficiary
        || proof.type !== "INITIAL_MEMBER" || proof.level !== "MEMBER" || !date(proof.createdAt) || !date(proof.effectiveAt)
        || proof.effectiveAt.getTime() > event.receivedAt.getTime()) fail("V3_DIRECT_BENEFICIARY_INVALID");
    }
    const existing = await find(tx, SOURCES, sourceId);
    if (existing) {
      const expectedBeneficiary = directEligible ? event.ancestorMemberIds[0] || null : null;
      const expectedAmount = expectedBeneficiary ? calculateDirectRewardFen(event.amountFen) : 0;
      if (existing.domain !== "V3" || existing.fundDomain !== "TEST_SIMULATION" || existing.eventId !== eventId
        || existing.beneficiaryMemberId !== expectedBeneficiary || existing.amountFen !== expectedAmount
        || existing.settlementDate !== settlementDate) fail("V3_DIRECT_SOURCE_INCONSISTENT");
      const reward = await find(tx, REWARDS, sourceId);
      if (expectedBeneficiary && (!reward || reward.domain !== "V3" || reward.fundDomain !== "TEST_SIMULATION"
        || reward.isTestData !== true || reward.type !== "DIRECT" || reward.eventId !== eventId || reward.orderId !== event.orderId
        || reward.beneficiaryMemberId !== expectedBeneficiary || reward.amountFen !== expectedAmount
        || reward.settlementDate !== settlementDate || reward.status !== "PENDING_WEEKLY_SETTLEMENT"
        || reward.ruleVersion !== V3_FINANCE_RULE_VERSION)) fail("V3_DIRECT_SOURCE_INCONSISTENT");
      if (!expectedBeneficiary && reward) fail("V3_DIRECT_SOURCE_INCONSISTENT");
      return { created: false, reason: "ALREADY_PROCESSED" };
    }
    const amountFen = beneficiary ? calculateDirectRewardFen(event.amountFen) : 0;
    if (beneficiary) {
      await tx.collection(REWARDS).add({ data: { _id: sourceId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
        type: "DIRECT", eventId, orderId: event.orderId, beneficiaryMemberId: beneficiary, amountFen, settlementDate,
        status: "PENDING_WEEKLY_SETTLEMENT", ruleVersion: V3_FINANCE_RULE_VERSION, createdAt: db.serverDate() } });
    }
    await tx.collection(SOURCES).add({ data: { _id: sourceId, domain: "V3", fundDomain: "TEST_SIMULATION", eventId,
      beneficiaryMemberId: beneficiary, amountFen, settlementDate, createdAt: db.serverDate() } });
    return { created: true, beneficiaryMemberId: beneficiary, amountFen, settlementDate };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-direct" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-direct-recheck" });
  }
  return result.result || result;
}
module.exports = { SOURCES, REWARDS, createSimulatedDirectReward };
