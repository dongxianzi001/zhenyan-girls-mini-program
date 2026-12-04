// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { resolveV3GradesAt } = require("./v3-grade-history");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const { weeklySettlementDate } = require("./v3-weekly-period");
const { calculateTeamRewardFen } = require("./v3-team-peer-reward");
const { V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");
const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
const BASELINE = "V3-BUSINESS-BASELINE-20261031-REV2";
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// Confirmed simple chains: equal-level markets stop at the nearest agent.
// A level recurring after a different level is a complex nesting case that
// requires the baseline's specific-case validation before settlement.
function eligibleMarketAncestors(grades) {
  if (!Array.isArray(grades) || grades.length > 100) fail("V3_MARKET_CHAIN_INVALID");
  let lastRank = 0; const seen = new Set(); const seenLevels = new Set(); const recipients = [];
  for (const grade of grades) {
    if (!grade || typeof grade.memberId !== "string" || !grade.memberId || seen.has(grade.memberId)) fail("V3_MARKET_CHAIN_INVALID");
    seen.add(grade.memberId);
    const rank = LEVELS.indexOf(grade.level);
    if (rank < 0) fail("V3_MARKET_CHAIN_INVALID");
    if (!rank) continue;
    if (seenLevels.has(rank) && rank !== lastRank) fail("V3_MARKET_COMPLEX_UNRESOLVED");
    lastRank = rank;
    if (!seenLevels.has(rank)) recipients.push({ memberId: grade.memberId, level: grade.level });
    seenLevels.add(rank);
  }
  return recipients;
}

// Include the buyer as a same-level boundary, then exclude the buyer's own
// purchase. Cross-level recurring markets still require case validation.
function eligiblePurchaseMarkets(grades) {
  if (!Array.isArray(grades)) fail("V3_MARKET_CHAIN_INVALID");
  if (!grades.length) return [];
  const buyer = grades[0], ancestors = grades.slice(1);
  if (!buyer || typeof buyer.memberId !== "string" || !buyer.memberId || !LEVELS.includes(buyer.level)
    || ancestors.some((grade) => !grade || typeof grade.memberId !== "string" || !grade.memberId
      || grade.memberId === buyer.memberId || !LEVELS.includes(grade.level))) fail("V3_MARKET_CHAIN_INVALID");
  if (buyer && buyer.level !== "MEMBER" && ancestors.some((grade) => grade.level === buyer.level)) {
    if (ancestors[0].level === buyer.level) return eligibleMarketAncestors(grades).slice(1);
    fail("V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED");
  }
  return eligibleMarketAncestors(ancestors);
}

// TEST simulation only. One immutable record per receipt contains W/M source
// candidates; no wallet, formal reward or payment record is modified.
async function recordSimulatedMarkets({ db, eventId, runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (typeof eventId !== "string" || !eventId.startsWith("ORDER_RECEIVED:") || eventId.length <= 15) fail("V3_MARKET_SOURCE_INVALID");
  const event = await find(db, "v3EconomicEvents", eventId);
  if (!event || event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || event.baseline !== BASELINE
    || eventId !== `ORDER_RECEIVED:${event.orderId}` || !date(event.receivedAt) || !Array.isArray(event.ancestorMemberIds)
    || event.ancestorMemberIds.includes(event.buyerMemberId) || new Set(event.ancestorMemberIds).size !== event.ancestorMemberIds.length
    || !Number.isSafeInteger(event.amountFen) || event.amountFen <= 0) fail("V3_MARKET_SOURCE_INVALID");
  if (!event.performanceConfigSnapshot || typeof event.performanceConfigSnapshot.teamPerformanceEligible !== "boolean") fail("V3_MARKET_ELIGIBILITY_UNCONFIRMED");
  const teamEligible = event.performanceConfigSnapshot.teamPerformanceEligible;
  const grades = teamEligible ? await resolveV3GradesAt({ db, memberIds: [event.buyerMemberId, ...event.ancestorMemberIds], at: event.receivedAt, runtimeContext }) : [];
  const recipients = eligiblePurchaseMarkets(grades);
  let week = null; let weeklyStatus = "READY";
  try { week = weeklySettlementDate(event.receivedAt); }
  catch (error) { if (error.code !== "WEEKLY_CUTOFF_BOUNDARY_UNDECIDED") throw error; weeklyStatus = "PENDING_POLICY"; }
  const month = new Date(event.receivedAt.getTime() + 8 * 3600000).toISOString().slice(0, 7);
  const sourceId = `V3_SIM_MARKETS:${eventId}`;
  const expected = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId,
    orderId: event.orderId, buyerMemberId: event.buyerMemberId, amountFen: event.amountFen,
    receivedAt: event.receivedAt, week, weeklyStatus, month, recipients, teamRewardsRequired: true };
  const execute = async (tx) => {
    const current = await find(tx, "v3EconomicEvents", eventId);
    const order = await find(tx, "orders", event.orderId);
    if (!current || current.domain !== "V3" || current.type !== "ORDER_RECEIVED" || current.baseline !== BASELINE
      || current.orderId !== event.orderId || current.buyerMemberId !== event.buyerMemberId || current.buyerUserId !== event.buyerUserId
      || current.packageCode !== event.packageCode || current.amountFen !== event.amountFen || !date(current.receivedAt) || current.receivedAt.getTime() !== event.receivedAt.getTime()
      || JSON.stringify(current.ancestorMemberIds) !== JSON.stringify(event.ancestorMemberIds)
      || !current.performanceConfigSnapshot || current.performanceConfigSnapshot.teamPerformanceEligible !== teamEligible
      || !order || order.economicDomain !== "V3" || order.businessBaseline !== BASELINE || order.status !== "RECEIVED"
      || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId || order.goodsAmountFen !== event.amountFen
      || order.payAmountFen !== event.amountFen || order.freightFen !== 0 || !order.paymentReview || order.paymentReview.status !== "CONFIRMED"
      || !date(order.receivedAt) || order.receivedAt.getTime() !== event.receivedAt.getTime()
      || !date(order.paidAt) || !date(order.shippedAt) || order.paidAt > order.shippedAt
      || !isValidReceiptEvidence({ order, event })
      || (!isKnownPackageOrder(order, current) && !isConfiguredPackageOrder(order, current))
      || !order.performanceConfigSnapshot || order.performanceConfigSnapshot.teamPerformanceEligible !== teamEligible
      || (isKnownPackageOrder(order, current) && !teamEligible)) fail("V3_MARKET_SOURCE_INVALID");
    const previous = await find(tx, "v3SimulatedMarketSources", sourceId);
    if (previous) {
      for (const key of ["domain", "fundDomain", "isTestData", "eventId", "orderId", "buyerMemberId", "amountFen", "week", "weeklyStatus", "month"]) {
        if (previous[key] !== expected[key]) fail("V3_MARKET_SOURCE_INCONSISTENT");
      }
      if (previous.teamRewardsRequired !== true || !date(previous.receivedAt) || previous.receivedAt.getTime() !== expected.receivedAt.getTime()
        || JSON.stringify(previous.recipients) !== JSON.stringify(recipients)) fail("V3_MARKET_SOURCE_INCONSISTENT");
      if (previous.teamRewardsRequired === true && weeklyStatus === "READY") {
        for (const recipient of recipients) {
          const reward = await find(tx, "v3SimulatedTeamRewards", `V3_SIM_TEAM:${eventId}:${recipient.memberId}`);
          if (!reward || reward.domain !== "V3" || reward.fundDomain !== "TEST_SIMULATION" || reward.isTestData !== true
            || reward.type !== "TEAM" || reward.eventId !== eventId || reward.orderId !== event.orderId
            || reward.beneficiaryMemberId !== recipient.memberId || reward.level !== recipient.level
            || reward.amountFen !== calculateTeamRewardFen(event.amountFen, recipient.level) || reward.settlementDate !== week
            || reward.status !== "PENDING_WEEKLY_SETTLEMENT" || reward.ruleVersion !== V3_FINANCE_RULE_VERSION) fail("V3_MARKET_SOURCE_INCONSISTENT");
        }
      }
      return { created: false, reason: "ALREADY_PROCESSED" };
    }
    await tx.collection("v3SimulatedMarketSources").add({ data: Object.assign({ _id: sourceId, createdAt: db.serverDate() }, expected) });
    if (weeklyStatus === "READY") {
      for (const recipient of recipients) {
        await tx.collection("v3SimulatedTeamRewards").add({ data: { _id: `V3_SIM_TEAM:${eventId}:${recipient.memberId}`,
          domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, type: "TEAM", eventId, orderId: event.orderId,
          beneficiaryMemberId: recipient.memberId, level: recipient.level, amountFen: calculateTeamRewardFen(event.amountFen, recipient.level),
          settlementDate: week, status: "PENDING_WEEKLY_SETTLEMENT", ruleVersion: V3_FINANCE_RULE_VERSION, createdAt: db.serverDate() } });
      }
    }
    return { created: true, recipientCount: recipients.length, weeklyStatus };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-markets" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-markets-recheck" });
  }
  return result.result || result;
}
module.exports = { eligibleMarketAncestors, eligiblePurchaseMarkets, recordSimulatedMarkets };
