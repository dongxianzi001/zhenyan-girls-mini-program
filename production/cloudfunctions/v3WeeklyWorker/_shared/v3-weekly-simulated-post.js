// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { itemHash } = require("./v3-weekly-snapshot-stage");
const { cutoff } = require("./v3-receipt-week-fence");
const { weeklySettlementDate } = require("./v3-weekly-period");
const { calculateDirectRewardFen, V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");
const { calculateTeamRewardFen } = require("./v3-team-peer-reward");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const { evidenceHash, directEvidenceHash } = require("./v3-weekly-evidence");
const { validReadyTeamPosting } = require("./v3-weekly-team-ready-proof");
function fail(code) { throw Object.assign(new Error(code), { code }); }
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
async function find(tx, name, id) { return (await tx.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal TEST simulation only. The coordinator must use trusted time/index.
// This creates no formal TEAM_POSTED event, wallet credit, or withdrawal right.
async function postSimulatedWeeklyItem({ db, settlementDate, index, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const end = cutoff(settlementDate);
  if (!date(now) || now.getTime() < end.getTime() + 2 * 3600000 || !Number.isSafeInteger(index) || index < 0) fail("V3_WEEK_POST_INVALID");
  const runId = `V3_SIM_WEEK:${settlementDate}`, itemId = `V3_SIM_WEEK_ITEM:${settlementDate}:${index}`;
  const execute = async (tx) => {
    const run = await find(tx, "v3SimulatedWeeklyRuns", runId);
    const fence = await find(tx, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`);
    const control = await find(tx, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
    if (!run || run.domain !== "V3" || run.fundDomain !== "TEST_SIMULATION" || run.isTestData !== true || run.status !== "VERIFIED"
      || run.snapshotVerified !== true || run.settlementDate !== settlementDate || !/^[a-f0-9]{64}$/.test(run.snapshotDigest || "")
      || !Number.isSafeInteger(run.itemCount) || run.itemCount < 0 || !Number.isSafeInteger(run.nextIndex) || run.nextIndex < 0
      || run.nextIndex > run.itemCount || index >= run.itemCount || !Array.isArray(run.itemHashes) || run.itemHashes.length !== run.itemCount) fail("V3_WEEK_RUN_INVALID");
    if (!fence || fence.domain !== "V3" || fence.week !== settlementDate || fence.status !== "CLOSED" || fence.boundaryCount !== 0
      || fence.revision !== run.fenceRevision || !date(fence.closedAt) || !date(run.fenceClosedAt)
      || fence.closedAt.getTime() !== run.fenceClosedAt.getTime()) fail("V3_WEEK_RECEIPTS_NOT_FENCED");
    if (!control || control.domain !== "V3" || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
      || !date(control.fenceStartedAt) || !date(run.fenceStartedAt) || control.fenceStartedAt.getTime() !== run.fenceStartedAt.getTime()) fail("V3_WEEK_CONTROL_NOT_READY");
    const item = await find(tx, "v3SimulatedWeeklyItems", itemId);
    if (!item || item.domain !== "V3" || item.fundDomain !== "TEST_SIMULATION" || item.isTestData !== true
      || item.runId !== runId || item.index !== index || item.status !== "PREPARING" || !["DIRECT", "TEAM"].includes(item.type)
      || !Number.isSafeInteger(item.amountFen) || item.amountFen < 0 || item.ruleVersion !== V3_FINANCE_RULE_VERSION
      || !/^[a-f0-9]{64}$/.test(item.evidenceHash || "")
      || item.itemHash !== run.itemHashes[index] || itemHash(item, run.snapshotDigest) !== run.itemHashes[index]) fail("V3_WEEK_ITEM_INVALID");
    const postedId = `V3_SIM_WEEK_POSTED:${item.rewardId}`;
    const prior = await find(tx, "v3SimulatedWeeklyPosted", postedId);
    if (run.nextIndex > index) {
      if (!prior || prior.domain !== "V3" || prior.fundDomain !== "TEST_SIMULATION" || prior.isTestData !== true
        || prior.status !== "SIMULATED_POSTED" || !((prior.runId === runId && prior.itemId === itemId && prior.itemHash === item.itemHash)
          || (prior.legacyRunId === runId && prior.legacyItemId === itemId && prior.legacyItemHash === item.itemHash))
        || prior.rewardId !== item.rewardId || prior.amountFen !== item.amountFen || prior.beneficiaryMemberId !== item.beneficiaryMemberId
        || prior.settlementDate !== settlementDate || prior.eventId !== item.eventId || prior.type !== item.type) fail("V3_WEEK_POST_INCONSISTENT");
      if (item.type === "TEAM" && prior.runId !== runId) {
        const eventRun = await find(tx, "v3SimulatedTeamEventRuns", prior.runId);
        const eventItem = await find(tx, "v3SimulatedTeamEventItems", prior.itemId);
        if (!validReadyTeamPosting({ posted: prior, run: eventRun, item: eventItem, settlementDate, mainItem: item })) fail("V3_WEEK_POST_INCONSISTENT");
      }
      return { posted: false, reason: "ALREADY_POSTED", index };
    }
    if (run.nextIndex !== index) fail("V3_WEEK_POST_OUT_OF_ORDER");
    const event = await find(tx, "v3EconomicEvents", item.eventId);
    const order = await find(tx, "orders", item.orderId);
    const kind = item.type === "DIRECT" ? "DIRECT_SIMULATION" : "MARKET_SIMULATION";
    const task = await find(tx, "v3EconomicTasks", `V3_TASK:${kind}:${item.eventId}`);
    if (!event || event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || event._id !== `ORDER_RECEIVED:${item.orderId}`
      || event.orderId !== item.orderId || event.baseline !== "V3-BUSINESS-BASELINE-20261031-REV2" || !date(event.receivedAt)
      || weeklySettlementDate(event.receivedAt) !== settlementDate || !Array.isArray(event.ancestorMemberIds)
      || event.ancestorMemberIds.some((id) => typeof id !== "string" || !id.trim() || id !== id.trim())
      || !event.ancestorMemberIds.includes(item.beneficiaryMemberId) || event.ancestorMemberIds.includes(event.buyerMemberId)
      || new Set(event.ancestorMemberIds).size !== event.ancestorMemberIds.length
      || !task || task.domain !== "V3" || task.kind !== kind || task.eventId !== item.eventId || task.status !== "DONE"
      || !order || order.economicDomain !== "V3" || order.status !== "RECEIVED" || order.businessBaseline !== event.baseline
      || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId || order.goodsAmountFen !== event.amountFen
      || order.payAmountFen !== event.amountFen || order.freightFen !== 0 || !order.paymentReview || order.paymentReview.status !== "CONFIRMED"
      || !date(order.paidAt) || !date(order.shippedAt) || order.paidAt > order.shippedAt || !date(order.receivedAt)
      || order.receivedAt.getTime() !== event.receivedAt.getTime() || !isValidReceiptEvidence({ order, event })
      || (!isKnownPackageOrder(order, event) && !isConfiguredPackageOrder(order, event))) fail("V3_WEEK_SOURCE_INVALID");
    const market = await find(tx, "v3SimulatedMarketSources", `V3_SIM_MARKETS:${item.eventId}`);
    const independentDirect = item.type === "DIRECT" && directEvidenceHash(event, order) === item.evidenceHash;
    if (!independentDirect && (!market || market.domain !== "V3" || market.fundDomain !== "TEST_SIMULATION" || market.isTestData !== true
      || market.eventId !== item.eventId || market.orderId !== item.orderId || market.amountFen !== event.amountFen
      || market.buyerMemberId !== event.buyerMemberId || !date(market.receivedAt) || market.receivedAt.getTime() !== event.receivedAt.getTime()
      || market.week !== settlementDate || market.weeklyStatus !== "READY" || market.teamRewardsRequired !== true
      || !Array.isArray(market.recipients) || evidenceHash(event, order, market.recipients) !== item.evidenceHash)) fail("V3_WEEK_SOURCE_INVALID");
    const reward = await find(tx, item.type === "DIRECT" ? "v3SimulatedDirectRewards" : "v3SimulatedTeamRewards", item.rewardId);
    if (!reward || reward.domain !== "V3" || reward.fundDomain !== "TEST_SIMULATION" || reward.isTestData !== true
      || reward.status !== "PENDING_WEEKLY_SETTLEMENT" || reward.type !== item.type || reward.eventId !== item.eventId
      || reward.orderId !== item.orderId || reward.beneficiaryMemberId !== item.beneficiaryMemberId || reward.amountFen !== item.amountFen
      || reward.settlementDate !== settlementDate || reward.ruleVersion !== item.ruleVersion) fail("V3_WEEK_SOURCE_INVALID");
    if (item.type === "DIRECT") {
      const source = await find(tx, "v3SimulatedDirectSources", `V3_SIM_DIRECT:${item.eventId}`);
      if (item.rewardId !== `V3_SIM_DIRECT:${item.eventId}` || event.ancestorMemberIds[0] !== item.beneficiaryMemberId || item.level !== null
        || !event.rewardConfigSnapshot || event.rewardConfigSnapshot.directEligible !== true || !order.rewardConfigSnapshot || order.rewardConfigSnapshot.directEligible !== true
        || item.amountFen !== calculateDirectRewardFen(event.amountFen) || !source || source.domain !== "V3" || source.fundDomain !== "TEST_SIMULATION"
        || source.eventId !== item.eventId || source.beneficiaryMemberId !== item.beneficiaryMemberId || source.amountFen !== item.amountFen
        || source.settlementDate !== settlementDate) fail("V3_WEEK_SOURCE_INVALID");
    } else {
      if (item.rewardId !== `V3_SIM_TEAM:${item.eventId}:${item.beneficiaryMemberId}` || !["DISTRICT", "CITY", "PROVINCE"].includes(item.level)
        || reward.level !== item.level || item.amountFen !== calculateTeamRewardFen(event.amountFen, item.level)
        || !event.performanceConfigSnapshot || event.performanceConfigSnapshot.teamPerformanceEligible !== true
        || !order.performanceConfigSnapshot || order.performanceConfigSnapshot.teamPerformanceEligible !== true
        || !market || market.domain !== "V3" || market.fundDomain !== "TEST_SIMULATION" || market.isTestData !== true
        || market.eventId !== item.eventId || market.orderId !== item.orderId || market.amountFen !== event.amountFen
        || market.buyerMemberId !== event.buyerMemberId || !date(market.receivedAt) || market.receivedAt.getTime() !== event.receivedAt.getTime()
        || market.week !== settlementDate || market.weeklyStatus !== "READY" || market.teamRewardsRequired !== true
        || !Array.isArray(market.recipients) || market.recipients.filter((r) => r && r.memberId === item.beneficiaryMemberId && r.level === item.level).length !== 1) fail("V3_WEEK_SOURCE_INVALID");
    }
    if (prior) {
      if (item.type === "TEAM") {
        const independentRun = await find(tx, "v3SimulatedTeamEventRuns", prior.runId);
        const independentItem = prior.itemId && await find(tx, "v3SimulatedTeamEventItems", prior.itemId);
        if (!validReadyTeamPosting({ posted: prior, run: independentRun, item: independentItem, settlementDate, mainItem: item })
          || (prior.legacyRunId && (prior.legacyRunId !== runId || prior.legacyItemId !== itemId || prior.legacyItemHash !== item.itemHash))) fail("V3_WEEK_POST_INCONSISTENT");
        await tx.collection("v3SimulatedWeeklyPosted").doc(postedId).update({ data: { legacyRunId: runId, legacyItemId: itemId, legacyItemHash: item.itemHash } });
        await tx.collection("v3SimulatedWeeklyRuns").doc(runId).update({ data: { nextIndex: index + 1, updatedAt: db.serverDate() } });
        return { posted: false, reason: "ALREADY_POSTED_BY_TEAM_EVENT", index };
      }
      const independentRun = await find(tx, "v3SimulatedDirectWeeklyRuns", `V3_SIM_DIRECT_WEEK:${settlementDate}`);
      const independentItem = prior.itemId && await find(tx, "v3SimulatedDirectWeeklyItems", prior.itemId);
      if (prior.domain !== "V3" || prior.fundDomain !== "TEST_SIMULATION" || prior.isTestData !== true || prior.status !== "SIMULATED_POSTED"
        || prior.type !== "DIRECT" || prior.runId !== `V3_SIM_DIRECT_WEEK:${settlementDate}` || prior.rewardId !== item.rewardId
        || prior.eventId !== item.eventId || prior.beneficiaryMemberId !== item.beneficiaryMemberId || prior.amountFen !== item.amountFen
        || prior.settlementDate !== settlementDate || !independentRun || independentRun.domain !== "V3"
        || independentRun.fundDomain !== "TEST_SIMULATION" || independentRun.isTestData !== true || !["VERIFIED", "SIMULATION_COMPLETE"].includes(independentRun.status)
        || independentRun.snapshotVerified !== true || independentRun.settlementDate !== settlementDate
        || !/^[a-f0-9]{64}$/.test(independentRun.snapshotDigest || "") || !Number.isSafeInteger(independentRun.itemCount)
        || !Number.isSafeInteger(independentRun.nextIndex) || !independentItem || independentItem.runId !== independentRun._id
        || !Number.isSafeInteger(independentItem.index) || independentItem.index < 0 || independentItem.index >= independentRun.nextIndex
        || independentItem.index >= independentRun.itemCount || !Array.isArray(independentRun.itemHashes)
        || independentRun.itemHashes.length !== independentRun.itemCount || independentRun.itemHashes[independentItem.index] !== independentItem.itemHash
        || itemHash(independentItem, independentRun.snapshotDigest) !== independentItem.itemHash || prior.itemHash !== independentItem.itemHash
        || independentItem.rewardId !== item.rewardId || independentItem.eventId !== item.eventId
        || independentItem.amountFen !== item.amountFen || independentItem.beneficiaryMemberId !== item.beneficiaryMemberId
        || independentItem.evidenceHash !== directEvidenceHash(event, order)
        || (prior.legacyRunId && (prior.legacyRunId !== runId || prior.legacyItemId !== itemId || prior.legacyItemHash !== item.itemHash))) fail("V3_WEEK_POST_INCONSISTENT");
      await tx.collection("v3SimulatedWeeklyPosted").doc(postedId).update({ data: { legacyRunId: runId, legacyItemId: itemId, legacyItemHash: item.itemHash } });
      await tx.collection("v3SimulatedWeeklyRuns").doc(runId).update({ data: { nextIndex: index + 1, updatedAt: db.serverDate() } });
      return { posted: false, reason: "ALREADY_POSTED_BY_DIRECT", index };
    }
    await tx.collection("v3SimulatedWeeklyPosted").add({ data: { _id: postedId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
      status: "SIMULATED_POSTED", settlementDate, runId, itemId, rewardId: item.rewardId, itemHash: item.itemHash,
      type: item.type, eventId: item.eventId, beneficiaryMemberId: item.beneficiaryMemberId, amountFen: item.amountFen, createdAt: db.serverDate() } });
    await tx.collection("v3SimulatedWeeklyRuns").doc(runId).update({ data: { nextIndex: index + 1, updatedAt: db.serverDate() } });
    return { posted: true, index };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-week-post" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-week-post-recheck" });
  }
  return result && result.result !== undefined ? result.result : result;
}
module.exports = { postSimulatedWeeklyItem };
