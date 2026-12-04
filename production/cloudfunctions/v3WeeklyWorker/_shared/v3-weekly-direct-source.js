// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { calculateDirectRewardFen, V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");
const { weeklySettlementDate } = require("./v3-weekly-period");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const { directEvidenceHash } = require("./v3-weekly-evidence");
const { isTestRuntime } = require("./test-runtime");
const { cutoff } = require("./v3-receipt-week-fence");
const { scanEvents } = require("./v3-weekly-source-scan");
const { createHash } = require("crypto");
const BASELINE = "V3-BUSINESS-BASELINE-20261031-REV2";
const validDate = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail() { throw Object.assign(new Error("V3_WEEK_DIRECT_INVALID"), { code: "V3_WEEK_DIRECT_INVALID" }); }

// Validates one DIRECT source without interpreting the buyer's market tree.
// This function is read-only and does not by itself authorize or post a reward.
function validateDirectSource({ settlementDate, event, order, task, source, reward }) {
  if (!event || event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || event.baseline !== BASELINE
    || event._id !== `ORDER_RECEIVED:${event.orderId}` || !validDate(event.receivedAt)
    || weeklySettlementDate(event.receivedAt) !== settlementDate || !Number.isSafeInteger(event.amountFen) || event.amountFen <= 0
    || typeof event.buyerMemberId !== "string" || !event.buyerMemberId || !Array.isArray(event.ancestorMemberIds)
    || event.ancestorMemberIds.some((id) => typeof id !== "string" || !id.trim() || id !== id.trim())
    || event.ancestorMemberIds.includes(event.buyerMemberId) || new Set(event.ancestorMemberIds).size !== event.ancestorMemberIds.length
    || !event.rewardConfigSnapshot || typeof event.rewardConfigSnapshot.directEligible !== "boolean") fail();
  if (!order || order.economicDomain !== "V3" || order.businessBaseline !== BASELINE || order.status !== "RECEIVED"
    || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId
    || order.goodsAmountFen !== event.amountFen || order.payAmountFen !== event.amountFen || order.freightFen !== 0
    || !order.paymentReview || order.paymentReview.status !== "CONFIRMED" || !validDate(order.paidAt)
    || !validDate(order.shippedAt) || order.paidAt > order.shippedAt || !validDate(order.receivedAt)
    || order.receivedAt.getTime() !== event.receivedAt.getTime() || !isValidReceiptEvidence({ order, event })
    || (!isKnownPackageOrder(order, event) && !isConfiguredPackageOrder(order, event))
    || (isKnownPackageOrder(order, event) && event.rewardConfigSnapshot.directEligible !== true)
    || !order.rewardConfigSnapshot || order.rewardConfigSnapshot.directEligible !== event.rewardConfigSnapshot.directEligible) fail();
  if (!task || task._id !== `V3_TASK:DIRECT_SIMULATION:${event._id}` || task.domain !== "V3"
    || task.eventId !== event._id || task.kind !== "DIRECT_SIMULATION" || task.status !== "DONE") fail();
  const beneficiary = event.rewardConfigSnapshot.directEligible ? event.ancestorMemberIds[0] || null : null;
  const amountFen = beneficiary ? calculateDirectRewardFen(event.amountFen) : 0;
  const id = `V3_SIM_DIRECT:${event._id}`;
  if (!source || source._id !== id || source.domain !== "V3" || source.fundDomain !== "TEST_SIMULATION"
    || source.eventId !== event._id || source.beneficiaryMemberId !== beneficiary || source.amountFen !== amountFen
    || source.settlementDate !== settlementDate) fail();
  if (beneficiary) {
    if (!reward || reward._id !== id || reward.domain !== "V3" || reward.fundDomain !== "TEST_SIMULATION" || reward.isTestData !== true
      || reward.type !== "DIRECT" || reward.eventId !== event._id || reward.orderId !== event.orderId
      || reward.beneficiaryMemberId !== beneficiary || reward.amountFen !== amountFen || reward.settlementDate !== settlementDate
      || reward.status !== "PENDING_WEEKLY_SETTLEMENT" || reward.ruleVersion !== V3_FINANCE_RULE_VERSION) fail();
  } else if (reward) fail();
  return { beneficiaryMemberId: beneficiary, amountFen, evidenceHash: directEvidenceHash(event, order) };
}
async function scanDirectSources({ db, settlementDate, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) throw Object.assign(new Error("TEST_ENVIRONMENT_REQUIRED"), { code: "TEST_ENVIRONMENT_REQUIRED" });
  const end = cutoff(settlementDate), start = new Date(end.getTime() - 7 * 86400000);
  const find = async (name, id) => (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null;
  if (!validDate(now) || now <= end) fail();
  const [control, fence] = await Promise.all([find("v3WeeklySettlementControl", "V3_WEEK_CONTROL"), find("v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`)]);
  if (!control || control.domain !== "V3" || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
    || !validDate(control.fenceStartedAt) || control.fenceStartedAt > start || !fence || fence.domain !== "V3"
    || fence.week !== settlementDate || fence.status !== "CLOSED" || !Number.isSafeInteger(fence.revision) || fence.revision < 0
    || fence.boundaryCount !== 0 || !validDate(fence.closedAt) || fence.closedAt <= end || fence.closedAt > now) fail();
  const events = await scanEvents(db, { start, end });
  if (events.length !== fence.revision) fail();
  const items = [], eventEvidence = [];
  let totalFen = 0;
  for (const event of events) {
    const id = `V3_SIM_DIRECT:${event._id}`;
    const [order, task, source, reward] = await Promise.all([
      find("orders", event.orderId), find("v3EconomicTasks", `V3_TASK:DIRECT_SIMULATION:${event._id}`),
      find("v3SimulatedDirectSources", id), find("v3SimulatedDirectRewards", id)
    ]);
    const result = validateDirectSource({ settlementDate, event, order, task, source, reward });
    eventEvidence.push([event._id, result.beneficiaryMemberId, result.amountFen, result.evidenceHash]);
    totalFen += result.amountFen;
    if (!Number.isSafeInteger(totalFen)) fail();
    if (result.beneficiaryMemberId) items.push({ rewardId: id, type: "DIRECT", eventId: event._id, orderId: event.orderId,
      beneficiaryMemberId: result.beneficiaryMemberId, level: null, amountFen: result.amountFen,
      ruleVersion: V3_FINANCE_RULE_VERSION, evidenceHash: result.evidenceHash });
  }
  const [latestControl, latestFence] = await Promise.all([find("v3WeeklySettlementControl", "V3_WEEK_CONTROL"), find("v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`)]);
  if (!latestControl || latestControl.domain !== "V3" || latestControl.receiptWritersFenced !== true || latestControl.previousInstancesDrained !== true
    || !validDate(latestControl.fenceStartedAt) || latestControl.fenceStartedAt.getTime() !== control.fenceStartedAt.getTime()
    || !latestFence || latestFence.domain !== "V3" || latestFence.week !== settlementDate || latestFence.status !== "CLOSED"
    || latestFence.revision !== fence.revision || latestFence.boundaryCount !== 0 || !validDate(latestFence.closedAt)
    || latestFence.closedAt.getTime() !== fence.closedAt.getTime()) fail();
  const snapshotDigest = createHash("sha256").update(JSON.stringify(["V3_WEEK_DIRECT_SNAPSHOT_1", settlementDate,
    start.toISOString(), end.toISOString(), fence.revision, fence.closedAt.toISOString(), control.fenceStartedAt.toISOString(),
    eventEvidence, items]), "utf8").digest("hex");
  return { settlementDate, eventCount: events.length, directCount: items.length, directTotalFen: totalFen, items,
    fenceRevision: fence.revision, fenceClosedAt: fence.closedAt, fenceStartedAt: control.fenceStartedAt,
    snapshotDigest, fundDomain: "TEST_SIMULATION", isTestData: true, status: "PREVIEW_ONLY" };
}
module.exports = { validateDirectSource, scanDirectSources };
