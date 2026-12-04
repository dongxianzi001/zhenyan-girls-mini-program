// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const crypto = require("crypto");
const { recordPerformanceIfNeeded } = require("./performance");
const { recordRewardsIfEligible } = require("./reward-service");
const { runTransactionWithRetry, transactionErrorCode } = require("./transaction-retry");

const ORDERS = "orders";
const PROCESSING_LEASE_MS = 60 * 1000;
const REWARD_PROCESSING_STATUS = Object.freeze({ PENDING: "PENDING", PROCESSING: "PROCESSING", COMPLETED: "COMPLETED", FAILED: "FAILED" });

async function findOrder(collection, orderId) {
  const result = await collection.where({ _id: orderId }).limit(1).get();
  return result.data[0] || null;
}
function processingError(code) { const error = new Error(code); error.code = code; return error; }
function normalizeRewardProcessing(value, next = {}) {
  const current = value && typeof value === "object" ? value : {};
  const normalized = Object.assign({
    status: REWARD_PROCESSING_STATUS.PENDING,
    rewardRuleVersion: "",
    attempts: 0,
    directOrderIndex: 0,
    processingToken: "",
    processingStartedAt: null,
    processingLeaseExpiresAt: null,
    startedAt: null,
    completedAt: null,
    lastErrorCode: "",
    updatedAt: null
  }, current, next);
  normalized.attempts = Math.max(0, Number(normalized.attempts) || 0);
  normalized.directOrderIndex = Math.max(0, Number(normalized.directOrderIndex) || 0);
  return normalized;
}
function setWholeObject(db, value) { return db.command && typeof db.command.set === "function" ? db.command.set(value) : value; }
function timestamp(value) {
  if (value instanceof Date) return value.getTime();
  const parsed = new Date(value || 0).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}
function createProcessingToken() { return crypto.randomBytes(16).toString("hex"); }

async function beginProcessing(db, orderId, options = {}) {
  throw processingError("LEGACY_REWARD_DISABLED");
  const processingToken = String(options.processingToken || createProcessingToken());
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const result = await runTransactionWithRetry(db, async (transaction) => {
    const order = await findOrder(transaction.collection(ORDERS), orderId);
    if (!order) throw processingError("ORDER_NOT_FOUND");
    if (order.status !== "RECEIVED") throw processingError("ORDER_NOT_RECEIVED");
    const current = normalizeRewardProcessing(order.rewardProcessing);
    if (current.status === REWARD_PROCESSING_STATUS.COMPLETED) return { order, alreadyCompleted: true, inProgress: false, processingToken: "" };
    const currentToken = String(current.processingToken || "");
    if (current.status === REWARD_PROCESSING_STATUS.PROCESSING
      && currentToken && currentToken !== processingToken && timestamp(current.processingLeaseExpiresAt) > nowMs) {
      return { order, alreadyCompleted: false, inProgress: true, processingToken: "" };
    }
    const startedAt = new Date(nowMs);
    const rewardProcessing = normalizeRewardProcessing(current, {
      status: REWARD_PROCESSING_STATUS.PROCESSING,
      rewardRuleVersion: String(order.rewardRuleVersion || current.rewardRuleVersion || ""),
      attempts: Number(current.attempts || 0) + 1,
      processingToken,
      processingStartedAt: startedAt,
      processingLeaseExpiresAt: new Date(nowMs + PROCESSING_LEASE_MS),
      startedAt,
      completedAt: null,
      lastErrorCode: "",
      updatedAt: db.serverDate()
    });
    await transaction.collection(ORDERS).doc(orderId).update({ data: { rewardProcessing: setWholeObject(db, rewardProcessing), updatedAt: db.serverDate() } });
    return { order: Object.assign({}, order, { rewardProcessing }), alreadyCompleted: false, inProgress: false, processingToken };
  }, { step: "begin-order-reward-processing" });
  return result.result || result;
}

async function finishProcessing(db, orderId, processingToken) {
  await runTransactionWithRetry(db, async (transaction) => {
    const order = await findOrder(transaction.collection(ORDERS), orderId);
    if (!order) throw processingError("ORDER_NOT_FOUND");
    const current = normalizeRewardProcessing(order.rewardProcessing);
    if (current.status === REWARD_PROCESSING_STATUS.COMPLETED) return;
    if (!processingToken || current.processingToken !== processingToken) throw processingError("REWARD_PROCESSING_LEASE_LOST");
    const rewardProcessing = normalizeRewardProcessing(current, {
      status: REWARD_PROCESSING_STATUS.COMPLETED,
      rewardRuleVersion: String(order.rewardRuleVersion || ""),
      processingToken: "",
      processingLeaseExpiresAt: null,
      completedAt: db.serverDate(),
      lastErrorCode: "",
      updatedAt: db.serverDate()
    });
    await transaction.collection(ORDERS).doc(orderId).update({ data: { rewardProcessing: setWholeObject(db, rewardProcessing), updatedAt: db.serverDate() } });
  }, { step: "finish-order-reward-processing" });
}

async function failProcessing(db, orderId, processingToken, error) {
  try {
    await runTransactionWithRetry(db, async (transaction) => {
      const order = await findOrder(transaction.collection(ORDERS), orderId);
      if (!order) return;
      const current = normalizeRewardProcessing(order.rewardProcessing);
      if (current.status === REWARD_PROCESSING_STATUS.COMPLETED) return;
      if (current.status !== REWARD_PROCESSING_STATUS.PROCESSING
        || !processingToken
        || current.processingToken !== processingToken) return;
      const rewardProcessing = normalizeRewardProcessing(current, {
        status: REWARD_PROCESSING_STATUS.FAILED,
        processingToken: "",
        processingLeaseExpiresAt: null,
        completedAt: null,
        lastErrorCode: transactionErrorCode(error),
        updatedAt: db.serverDate()
      });
      await transaction.collection(ORDERS).doc(orderId).update({ data: { rewardProcessing: setWholeObject(db, rewardProcessing), updatedAt: db.serverDate() } });
    }, { step: "fail-order-reward-processing" });
  } catch (markError) {
    console.error("[order-reward-processing] failed to persist failure state", {
      orderId,
      code: transactionErrorCode(markError),
      step: markError && markError.transactionStep || "fail-order-reward-processing"
    });
  }
}

async function processOrderRewards({ db, orderId, processingToken, performanceAlreadyRecorded }) {
  throw processingError("LEGACY_REWARD_DISABLED");
  const started = await beginProcessing(db, orderId, { processingToken });
  if (started.alreadyCompleted) return { order: started.order, alreadyCompleted: true, inProgress: false, performance: null, rewards: { eligible: true, created: [], existing: [] } };
  if (started.inProgress) return { order: started.order, alreadyCompleted: false, inProgress: true, performance: null, rewards: { eligible: true, created: [], existing: [] } };
  try {
    if (!started.order.rewardRuleVersion) throw processingError("REWARD_RULE_VERSION_MISSING");
    const performance = performanceAlreadyRecorded
      ? { alreadyExists: true }
      : await recordPerformanceIfNeeded({ db, order: started.order });
    const rewards = await recordRewardsIfEligible({ db, order: started.order });
    if (rewards.umbrellaPending) throw processingError("UMBRELLA_REWARD_PENDING");
    await finishProcessing(db, orderId, started.processingToken);
    const completedOrder = await findOrder(db.collection(ORDERS), orderId);
    return { order: completedOrder || started.order, alreadyCompleted: false, inProgress: false, performance, rewards };
  } catch (error) {
    await failProcessing(db, orderId, started.processingToken, error);
    throw error;
  }
}

module.exports = { PROCESSING_LEASE_MS, REWARD_PROCESSING_STATUS, normalizeRewardProcessing, processOrderRewards, beginProcessing, finishProcessing, failProcessing };
