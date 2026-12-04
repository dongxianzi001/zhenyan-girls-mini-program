const crypto = require("crypto");
const { findOne, settlementKey, settleRewardLedger } = require("../wallet-service");
const {
  CREATE_SETTLEMENT_REWARD_CONFIRMATION,
  MAX_SETTLEMENT_TEST_REWARD_FEN,
  REMOVE_SETTLEMENT_REWARD_CONFIRMATION,
  SETTLEMENT_TEST_NAMESPACE,
  assertTestEnvironment,
  environmentError
} = require("./constants");

const REWARD_TYPE = "TEST_SETTLEMENT_REWARD";
const TEST_PURPOSE = "SETTLEMENT_FLOW";
const DEFAULT_SCENARIO_KEY = "V1";

function unwrapTransaction(result) {
  return result && Object.prototype.hasOwnProperty.call(result, "result") ? result.result : result;
}

function normalizeUserId(value) {
  const userId = String(value || "").trim();
  if (!userId || userId.length > 128) throw environmentError("INVALID_USER_ID", "TEST userId is invalid");
  return userId;
}

function normalizeAmountFen(value) {
  const amountFen = Number(value);
  if (!Number.isInteger(amountFen) || amountFen <= 0) {
    throw environmentError("INVALID_SETTLEMENT_TEST_AMOUNT", "amountFen must be a positive integer");
  }
  if (amountFen > MAX_SETTLEMENT_TEST_REWARD_FEN) {
    throw environmentError("SETTLEMENT_TEST_AMOUNT_TOO_LARGE", "amountFen exceeds the TEST safety limit");
  }
  return amountFen;
}

function normalizeScenarioKey(value) {
  if (value === undefined || value === null) return DEFAULT_SCENARIO_KEY;
  const scenarioKey = typeof value === "string" ? value.trim() : "";
  if (!/^[A-Z0-9_]{1,40}$/.test(scenarioKey)) {
    throw environmentError("INVALID_SETTLEMENT_TEST_SCENARIO", "scenarioKey must match ^[A-Z0-9_]{1,40}$");
  }
  return scenarioKey;
}

function ledgerIdentity(userId, scenarioKey = DEFAULT_SCENARIO_KEY) {
  const normalizedScenarioKey = normalizeScenarioKey(scenarioKey);
  const hashInput = normalizedScenarioKey === DEFAULT_SCENARIO_KEY ? userId : `${userId}:${normalizedScenarioKey}`;
  const suffix = crypto.createHash("sha256").update(hashInput).digest("hex").slice(0, 32);
  return {
    ledgerId: `TEST_SETTLEMENT_REWARD:${suffix}`,
    idempotencyKey: `TEST:SETTLEMENT:${userId}:${normalizedScenarioKey}`,
    scenarioKey: normalizedScenarioKey
  };
}

function assertMatchingLedger(ledger, userId, amountFen, identity) {
  const storedScenarioKey = ledger.testScenarioKey || DEFAULT_SCENARIO_KEY;
  if (ledger.userId !== userId || ledger.amountFen !== amountFen || ledger.idempotencyKey !== identity.idempotencyKey
    || ledger.rewardType !== REWARD_TYPE || ledger.seedNamespace !== SETTLEMENT_TEST_NAMESPACE
    || ledger.isTestData !== true || ledger.testPurpose !== TEST_PURPOSE
    || storedScenarioKey !== identity.scenarioKey) {
    throw environmentError("SETTLEMENT_TEST_REWARD_CONFLICT", "A different settlement TEST reward already exists for this user");
  }
}

async function ensurePendingTestLedger({ db, userId, amountFen, scenarioKey }) {
  const identity = ledgerIdentity(userId, scenarioKey);
  return unwrapTransaction(await db.runTransaction(async (transaction) => {
    const existing = await findOne(transaction.collection("rewardLedgers"), { _id: identity.ledgerId });
    if (existing) {
      assertMatchingLedger(existing, userId, amountFen, identity);
      return { created: false, ledger: existing };
    }
    const user = await findOne(transaction.collection("users"), { _id: userId });
    if (!user) throw environmentError("USER_NOT_FOUND", "The target TEST user does not exist");
    const ledger = {
      _id: identity.ledgerId,
      idempotencyKey: identity.idempotencyKey,
      userId,
      rewardType: REWARD_TYPE,
      amountFen,
      status: "PENDING",
      description: `【TEST】结算闭环测试奖励 · ${identity.scenarioKey}`,
      isTestData: true,
      seedNamespace: SETTLEMENT_TEST_NAMESPACE,
      testPurpose: TEST_PURPOSE,
      testScenarioKey: identity.scenarioKey,
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    };
    await transaction.collection("rewardLedgers").add({ data: ledger });
    return { created: true, ledger };
  }));
}

async function createSettlementTestReward({ db, envId, confirmation, userId: rawUserId, amountFen: rawAmountFen, scenarioKey: rawScenarioKey }) {
  assertTestEnvironment(envId);
  throw environmentError("SETTLEMENT_TEST_REWARD_DISABLED", "旧结算测试入口已停用，请使用 V3 模拟奖励");
  if (confirmation !== CREATE_SETTLEMENT_REWARD_CONFIRMATION) {
    throw environmentError("SETTLEMENT_TEST_REWARD_CONFIRMATION_REQUIRED", "Exact settlement TEST reward confirmation is required");
  }
  const userId = normalizeUserId(rawUserId);
  const amountFen = normalizeAmountFen(rawAmountFen);
  const scenarioKey = normalizeScenarioKey(rawScenarioKey);
  const pending = await ensurePendingTestLedger({ db, userId, amountFen, scenarioKey });
  const settled = await settleRewardLedger({ db, ledgerId: pending.ledger._id });
  return {
    created: pending.created && settled.created,
    idempotent: !pending.created || !settled.created,
    scenarioKey,
    ledger: settled.ledger,
    wallet: settled.wallet,
    walletRecord: settled.record
  };
}

async function removeSettlementTestReward({ db, envId, confirmation, userId: rawUserId, scenarioKey: rawScenarioKey }) {
  assertTestEnvironment(envId);
  throw environmentError("SETTLEMENT_TEST_REWARD_DISABLED", "历史测试奖励仅保留查询，不能删除");
  if (confirmation !== REMOVE_SETTLEMENT_REWARD_CONFIRMATION) {
    throw environmentError("REMOVE_SETTLEMENT_TEST_REWARD_CONFIRMATION_REQUIRED", "Exact settlement TEST reward removal confirmation is required");
  }
  const userId = normalizeUserId(rawUserId);
  const scenarioKey = normalizeScenarioKey(rawScenarioKey);
  const identity = ledgerIdentity(userId, scenarioKey);
  return unwrapTransaction(await db.runTransaction(async (transaction) => {
    const ledger = await findOne(transaction.collection("rewardLedgers"), { _id: identity.ledgerId });
    if (!ledger) return { removed: false, idempotent: true };
    assertMatchingLedger(ledger, userId, ledger.amountFen, identity);

    if (!ledger.createdAt || !db.command || typeof db.command.gte !== "function") {
      throw environmentError("SETTLEMENT_TEST_REWARD_ROLLBACK_UNSAFE", "Cannot prove that this TEST reward has not entered a settlement request");
    }
    const withdrawal = await findOne(transaction.collection("withdrawRequests"), {
      userId,
      createdAt: db.command.gte(ledger.createdAt)
    });
    if (withdrawal) {
      throw environmentError("SETTLEMENT_TEST_REWARD_IN_WITHDRAWAL_FLOW", "Settlement TEST reward cannot be removed after a settlement request exists");
    }

    const record = await findOne(transaction.collection("walletRecords"), { idempotencyKey: settlementKey(ledger._id) });
    if (record) {
      if (record.sourceType !== "REWARD_LEDGER" || record.sourceId !== ledger._id
        || record.direction !== "IN" || Number(record.amountFen) !== Number(ledger.amountFen)) {
        throw environmentError("SETTLEMENT_TEST_REWARD_ROLLBACK_UNSAFE", "Wallet record does not permit a safe TEST reward rollback");
      }
      const wallet = await findOne(transaction.collection("wallets"), { _id: record.walletId });
      if (!wallet || Number(wallet.availableBalanceFen || 0) < Number(record.amountFen || 0)) {
        throw environmentError("SETTLEMENT_TEST_REWARD_ROLLBACK_UNSAFE", "Wallet state does not permit a safe TEST reward rollback");
      }
      await transaction.collection("wallets").doc(wallet._id).update({
        data: {
          availableBalanceFen: Number(wallet.availableBalanceFen || 0) - Number(record.amountFen || 0),
          updatedAt: db.serverDate()
        }
      });
      await transaction.collection("walletRecords").doc(record._id).remove();
    }
    await transaction.collection("rewardLedgers").doc(ledger._id).remove();
    return { removed: true, idempotent: false, scenarioKey };
  }));
}

module.exports = {
  REWARD_TYPE,
  TEST_PURPOSE,
  DEFAULT_SCENARIO_KEY,
  createSettlementTestReward,
  ledgerIdentity,
  normalizeScenarioKey,
  removeSettlementTestReward
};
