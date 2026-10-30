const { getAncestors, getPeriodKey } = require("../_shared/performance");
const { normalizeRewardProcessing, processOrderRewards } = require("../_shared/order-reward-processing");
const { findNearestUmbrellaWinner } = require("../_shared/reward-service");
const { runTransactionWithRetry } = require("../_shared/transaction-retry");
const {
  CREATE_INACTIVE_TRAVERSAL_CONFIRMATION,
  INACTIVE_TRAVERSAL_TEST_NAMESPACE,
  assertTestEnvironment,
  environmentError
} = require("./constants");
const { IDS } = require("./replacement-test-scenario");

const ORDER_ID = "TEST_INACTIVE_TRAVERSAL_ORDER_D_V1";
const ORDER_NO = "TEST_INACTIVE_TRAVERSAL_D_V1";
const SCENARIO_KEY = "D_AFTER_C_INACTIVE_V1";
const RECEIVED_AT = new Date("2026-09-04T00:00:00.000Z");

async function findOne(collection, query) {
  const result = await collection.where(query).limit(1).get();
  return result.data[0] || null;
}

async function findAll(collection, query) {
  const result = await collection.where(query).limit(100).get();
  return result.data;
}

function number(value) { return Number(value) || 0; }
function unwrap(result) { return result && Object.prototype.hasOwnProperty.call(result, "result") ? result.result : result; }
function setWholeObject(db, value) { return db.command && typeof db.command.set === "function" ? db.command.set(value) : value; }

async function sequenceCount(db, userId) {
  const sequence = await findOne(db.collection("directRewardSequences"), { userId });
  return number(sequence && sequence.directEligibleOrderCount);
}

async function aggregateSnapshot(db, userId, periodKey) {
  const [profile, quarterly] = await Promise.all([
    findOne(db.collection("agentProfiles"), { userId }),
    findOne(db.collection("quarterlyPerformance"), { userId, periodKey })
  ]);
  return {
    agentProfileExists: Boolean(profile),
    quarterlyPerformanceExists: Boolean(quarterly),
    cumulativeDownlinePerformanceFen: number(profile && profile.cumulativeDownlinePerformanceFen),
    cumulativeUpgradeDownlinePerformanceFen: number(profile && profile.cumulativeUpgradeDownlinePerformanceFen),
    quarterlyDownlinePerformanceFen: number(quarterly && quarterly.downlinePerformanceFen),
    quarterlyTeamPerformanceFen: number(quarterly && quarterly.teamPerformanceFen)
  };
}

function aggregateDelta(before, after) {
  return Object.fromEntries([
    "cumulativeDownlinePerformanceFen",
    "cumulativeUpgradeDownlinePerformanceFen",
    "quarterlyDownlinePerformanceFen",
    "quarterlyTeamPerformanceFen"
  ].map((key) => [key, number(after && after[key]) - number(before && before[key])]));
}

async function classifyAncestorUsers(db, ancestorUserIds) {
  const eligibleActiveAncestorUserIds = [];
  const skippedInactiveUserIds = [];
  for (const userId of ancestorUserIds) {
    const user = await findOne(db.collection("users"), { _id: userId });
    if (user && user.participantStatus === "INACTIVE") skippedInactiveUserIds.push(userId);
    else eligibleActiveAncestorUserIds.push(userId);
  }
  return { eligibleActiveAncestorUserIds, skippedInactiveUserIds };
}

async function assertCompletedReplacementScenario(db) {
  const [original, buyer, replacement, record] = await Promise.all([
    findOne(db.collection("users"), { _id: IDS.C }),
    findOne(db.collection("users"), { _id: IDS.D }),
    findOne(db.collection("users"), { _id: IDS.E }),
    findOne(db.collection("replacementRecords"), { originalUserId: IDS.C, replacementUserId: IDS.E, status: "APPROVED" })
  ]);
  if (!record) throw environmentError("REPLACEMENT_NOT_APPROVED", "The replacement TEST scenario is not approved");
  const anchorUserId = String(record.referrerUserId || "").trim();
  if (!original || original.participantStatus !== "INACTIVE") throw environmentError("ORIGINAL_USER_NOT_INACTIVE", "TEST_REPL_C must be inactive");
  if (!buyer || buyer.referrerUserId !== IDS.C) throw environmentError("TEST_BUYER_RELATION_CHANGED", "TEST_REPL_D must remain under TEST_REPL_C");
  if (original.referrerUserId !== anchorUserId) throw environmentError("ORIGINAL_PARENT_CHANGED", "TEST_REPL_C must remain under the real anchor");
  if (!replacement || replacement.referrerUserId !== anchorUserId) throw environmentError("REPLACEMENT_RELATION_INCOMPLETE", "TEST_REPL_E must be attached to the real anchor");
  return { anchorUserId, buyer, original, record };
}

async function captureBefore(db, scenario) {
  const ancestorUserIds = await getAncestors(db, scenario.buyer);
  if (ancestorUserIds[0] !== IDS.C || ancestorUserIds[1] !== scenario.anchorUserId || ancestorUserIds.includes(IDS.E)) {
    throw environmentError("INACTIVE_TRAVERSAL_CHAIN_INVALID", "The replacement traversal chain is not in the expected state");
  }
  const periodKey = getPeriodKey(RECEIVED_AT);
  const [city, province, originalRewards, originalAggregate, anchorAggregate, originalSequence, anchorSequence] = await Promise.all([
    findNearestUmbrellaWinner(db, ancestorUserIds, "CITY"),
    findNearestUmbrellaWinner(db, ancestorUserIds, "PROVINCE"),
    findAll(db.collection("rewardLedgers"), { userId: IDS.C }),
    aggregateSnapshot(db, IDS.C, periodKey),
    aggregateSnapshot(db, scenario.anchorUserId, periodKey),
    sequenceCount(db, IDS.C),
    sequenceCount(db, scenario.anchorUserId)
  ]);
  const historyPerformance = await findOne(db.collection("performanceRecords"), { _id: "TEST_REPL_PERFORMANCE_C" });
  const historyReward = await findOne(db.collection("rewardLedgers"), { _id: "TEST_REPL_LEDGER_C" });
  if (!historyPerformance || number(historyPerformance.performanceFen) !== 10000
    || !historyReward || number(historyReward.amountFen) !== 1000 || originalSequence !== 2) {
    throw environmentError("REPLACEMENT_HISTORY_BASELINE_CHANGED", "The replacement history baseline is not intact");
  }
  const ancestorAggregates = {};
  for (const userId of ancestorUserIds) ancestorAggregates[userId] = await aggregateSnapshot(db, userId, periodKey);
  const buyerAggregate = await aggregateSnapshot(db, IDS.D, periodKey);
  return {
    periodKey,
    ancestorUserIds,
    inactiveUserIds: [IDS.C],
    original: {
      participantStatus: scenario.original.participantStatus,
      directEligibleOrderCount: originalSequence,
      historicalRewardCount: originalRewards.length,
      historicalRewardAmountFen: originalRewards.reduce((total, item) => total + number(item.amountFen), 0),
      aggregate: originalAggregate
    },
    anchor: { userId: scenario.anchorUserId, directEligibleOrderCount: anchorSequence, aggregate: anchorAggregate },
    buyerAggregate,
    ancestorAggregates,
    beneficiaries: { direct: "", city: city && city.userId || "", province: province && province.userId || "" }
  };
}

function buildOrder(db, scenario, before) {
  const rewardProcessing = normalizeRewardProcessing(null, {
    status: "PENDING",
    rewardRuleVersion: "V21_TEAM_UMBRELLA",
    updatedAt: db.serverDate()
  });
  return {
    _id: ORDER_ID,
    orderNo: ORDER_NO,
    openid: scenario.buyer.openid,
    buyerUserId: IDS.D,
    status: "RECEIVED",
    receivedAt: RECEIVED_AT,
    firstReceivedAt: RECEIVED_AT,
    rewardRuleVersion: "V21_TEAM_UMBRELLA",
    rewardRuleVersionFrozenAt: RECEIVED_AT,
    businessType: "PACKAGE_ORDER",
    productType: "PACKAGE",
    packageCode: "TEST_PRINCIPAL",
    packageName: "【TEST】INACTIVE穿透主理人方案",
    goodsAmountFen: 999900,
    payAmountFen: 999900,
    rewardConfigSnapshot: {
      directEligible: true,
      rewardBaseFen: 999900,
      cityEligible: true,
      cityRegionRewardFen: 2000,
      cityUmbrellaRewardFen: 2000,
      provinceEligible: true,
      provinceRegionRewardFen: 5000,
      provinceUmbrellaRewardFen: 5000
    },
    performanceConfigSnapshot: { teamPerformanceEligible: true, agentUpgradeEligible: true },
    rewardProcessing,
    umbrellaRewardProcessing: null,
    isTestData: true,
    seedNamespace: INACTIVE_TRAVERSAL_TEST_NAMESPACE,
    testPurpose: "INACTIVE_TRAVERSAL",
    testScenarioKey: SCENARIO_KEY,
    testBeforeSnapshot: before,
    testVerificationResult: null,
    createdAt: db.serverDate(),
    updatedAt: db.serverDate()
  };
}

function assertExistingOrder(order) {
  if (!order || order._id !== ORDER_ID || order.orderNo !== ORDER_NO || order.buyerUserId !== IDS.D
    || order.seedNamespace !== INACTIVE_TRAVERSAL_TEST_NAMESPACE || order.testScenarioKey !== SCENARIO_KEY) {
    throw environmentError("INACTIVE_TRAVERSAL_ORDER_CONFLICT", "The deterministic TEST order conflicts with existing data");
  }
}

async function ensureOrder(db, scenario, before) {
  return unwrap(await runTransactionWithRetry(db, async (transaction) => {
    const existing = await findOne(transaction.collection("orders"), { _id: ORDER_ID });
    if (existing) { assertExistingOrder(existing); return { order: existing, created: false }; }
    const order = buildOrder(db, scenario, before);
    await transaction.collection("orders").add({ data: order });
    return { order, created: true };
  }, { step: "create-inactive-traversal-test-order" }));
}

async function buildVerificationResult(db, before, processing) {
  const [order, performance, ledgers, originalAggregate, anchorAggregate, buyerAggregate, originalSequence, anchorSequence, originalRewards] = await Promise.all([
    findOne(db.collection("orders"), { _id: ORDER_ID }),
    findOne(db.collection("performanceRecords"), { orderId: ORDER_ID }),
    findAll(db.collection("rewardLedgers"), { sourceOrderId: ORDER_ID }),
    aggregateSnapshot(db, IDS.C, before.periodKey),
    aggregateSnapshot(db, before.anchor.userId, before.periodKey),
    aggregateSnapshot(db, IDS.D, before.periodKey),
    sequenceCount(db, IDS.C),
    sequenceCount(db, before.anchor.userId),
    findAll(db.collection("rewardLedgers"), { userId: IDS.C })
  ]);
  if (!order || !performance) throw environmentError("INACTIVE_TRAVERSAL_PROCESSING_INCOMPLETE", "The formal processor did not complete the TEST order");
  const rewardByType = Object.fromEntries(ledgers.map((item) => [item.rewardType, item]));
  const ancestorUserIds = performance.ancestorUserIds || [];
  const classification = await classifyAncestorUsers(db, ancestorUserIds);
  const ancestorPerformanceResults = [];
  for (const userId of ancestorUserIds) {
    const afterAggregate = await aggregateSnapshot(db, userId, before.periodKey);
    const legacyBeforeAggregate = userId === IDS.C ? before.original.aggregate
      : userId === before.anchor.userId ? before.anchor.aggregate : null;
    const beforeAggregate = before.ancestorAggregates && before.ancestorAggregates[userId] || legacyBeforeAggregate;
    const delta = beforeAggregate ? aggregateDelta(beforeAggregate, afterAggregate) : null;
    const eligible = classification.eligibleActiveAncestorUserIds.includes(userId);
    const persistedForOrder = Boolean(eligible && delta
      && afterAggregate.quarterlyPerformanceExists
      && delta.quarterlyDownlinePerformanceFen === number(performance.performanceFen)
      && delta.quarterlyTeamPerformanceFen === number(performance.performanceFen));
    ancestorPerformanceResults.push({
      userId,
      eligible,
      quarterlyPerformanceExists: afterAggregate.quarterlyPerformanceExists,
      deltaVerified: Boolean(delta),
      persistedForOrder,
      aggregateDelta: delta
    });
  }
  const persistedPerformanceAncestorUserIds = ancestorPerformanceResults.filter((item) => item.persistedForOrder).map((item) => item.userId);
  const missingPerformanceAncestorUserIds = ancestorPerformanceResults.filter((item) => item.eligible && item.deltaVerified && !item.persistedForOrder).map((item) => item.userId);
  const unverifiedPerformanceAncestorUserIds = ancestorPerformanceResults.filter((item) => item.eligible && !item.deltaVerified).map((item) => item.userId);
  const buyerDelta = before.buyerAggregate ? aggregateDelta(before.buyerAggregate, buyerAggregate) : null;
  return {
    before,
    after: {
      orderId: order._id,
      performanceRecordId: performance._id,
      generatedRewardLedgerIds: ledgers.map((item) => item._id),
      ancestorUserIds,
      skippedInactiveUserIds: classification.skippedInactiveUserIds,
      eligibleActiveAncestorUserIds: classification.eligibleActiveAncestorUserIds,
      persistedPerformanceAncestorUserIds,
      missingPerformanceAncestorUserIds,
      unverifiedPerformanceAncestorUserIds,
      performanceAggregationConsistent: missingPerformanceAncestorUserIds.length === 0 && unverifiedPerformanceAncestorUserIds.length === 0,
      ancestorPerformanceResults,
      buyerPerformance: {
        userId: IDS.D,
        quarterlyPerformanceExists: buyerAggregate.quarterlyPerformanceExists,
        aggregateDelta: buyerDelta,
        persistedForOrder: Boolean(buyerDelta && buyerAggregate.quarterlyPerformanceExists
          && buyerDelta.quarterlyTeamPerformanceFen === number(performance.performanceFen))
      },
      original: {
        directEligibleOrderCount: originalSequence,
        newRewardCount: originalRewards.length - before.original.historicalRewardCount,
        newRewardAmountFen: originalRewards.reduce((total, item) => total + number(item.amountFen), 0) - before.original.historicalRewardAmountFen,
        aggregateDelta: aggregateDelta(before.original.aggregate, originalAggregate)
      },
      anchor: {
        userId: before.anchor.userId,
        directEligibleOrderCount: anchorSequence,
        aggregateDelta: aggregateDelta(before.anchor.aggregate, anchorAggregate)
      },
      beneficiaries: {
        direct: rewardByType.DIRECT_REWARD && rewardByType.DIRECT_REWARD.userId || "",
        city: rewardByType.CITY_UMBRELLA_REWARD && rewardByType.CITY_UMBRELLA_REWARD.userId || "",
        province: rewardByType.PROVINCE_UMBRELLA_REWARD && rewardByType.PROVINCE_UMBRELLA_REWARD.userId || ""
      },
      rewardProcessingStatus: order.rewardProcessing && order.rewardProcessing.status || ""
    },
    processor: { alreadyCompleted: processing.alreadyCompleted === true, inProgress: processing.inProgress === true }
  };
}

async function storeVerificationResult(db, result) {
  await db.collection("orders").doc(ORDER_ID).update({
    data: { testVerificationResult: setWholeObject(db, result), updatedAt: db.serverDate() }
  });
}

async function createInactiveTraversalTestOrder({ db, envId, confirmation }) {
  assertTestEnvironment(envId);
  if (confirmation !== CREATE_INACTIVE_TRAVERSAL_CONFIRMATION) {
    throw environmentError("INACTIVE_TRAVERSAL_CONFIRMATION_REQUIRED", `Confirmation phrase required: ${CREATE_INACTIVE_TRAVERSAL_CONFIRMATION}`);
  }
  const scenario = await assertCompletedReplacementScenario(db);
  const existing = await findOne(db.collection("orders"), { _id: ORDER_ID });
  if (existing) {
    assertExistingOrder(existing);
    if (existing.testVerificationResult) {
      const refreshed = await buildVerificationResult(db, existing.testBeforeSnapshot, { alreadyCompleted: true, inProgress: false });
      return Object.assign({ alreadyProcessed: true }, refreshed);
    }
  }
  const before = existing && existing.testBeforeSnapshot || await captureBefore(db, scenario);
  await ensureOrder(db, scenario, before);
  const processing = await processOrderRewards({ db, orderId: ORDER_ID });
  if (processing.inProgress) throw environmentError("INACTIVE_TRAVERSAL_PROCESSING_IN_PROGRESS", "The TEST order is already being processed");
  const result = await buildVerificationResult(db, before, processing);
  await storeVerificationResult(db, result);
  return Object.assign({ alreadyProcessed: false }, result);
}

module.exports = {
  ORDER_ID,
  ORDER_NO,
  SCENARIO_KEY,
  assertCompletedReplacementScenario,
  buildOrder,
  buildVerificationResult,
  createInactiveTraversalTestOrder
};
