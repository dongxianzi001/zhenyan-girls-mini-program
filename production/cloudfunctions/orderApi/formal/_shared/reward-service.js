// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { calculateDirectReward, calculateRegionRewards, calculateUmbrellaRewards, hasRewardConfig } = require("./reward-calculator");
const { PRODUCT_TYPE, getRewardEligibility, normalizeProductType } = require("./product-model");
const { REWARD_RULE_VERSION, getRewardRules, resolveRewardRuleVersion } = require("./reward-rule-version");
const { runTransactionWithRetry } = require("./transaction-retry");

const USERS = "users";
const AGENT_PROFILES = "agentProfiles";
const PERFORMANCE_RECORDS = "performanceRecords";
const ORDERS = "orders";
const LEDGERS = "rewardLedgers";
const SEQUENCES = "directRewardSequences";
const REGION_AGENTS = "regionAgents";

async function findOne(collection, query) {
  const result = await collection.where(query).limit(1).get();
  return result.data[0] || null;
}

function setWholeObject(db, value) {
  return db.command && typeof db.command.set === "function" ? db.command.set(value) : value;
}

function isActiveParticipant(user) {
  return !user || user.participantStatus !== "INACTIVE";
}

function regionKey(level, address) {
  const provinceCode = String(address && address.province || "").trim();
  const cityCode = String(address && address.city || "").trim();
  if (!provinceCode || (level === "CITY" && !cityCode)) return "";
  return level === "CITY" ? `CITY:${provinceCode}:${cityCode}` : `PROVINCE:${provinceCode}`;
}

function ledgerKey(orderId, rewardType, userId) {
  return `ORDER:${orderId}:${rewardType}:${userId}`;
}

function isPackageCashRewardOrder(order) {
  return Boolean(order) && (
    String(order.businessType || "") === "PACKAGE_ORDER"
    || normalizeProductType(order.productType) === PRODUCT_TYPE.PACKAGE
  );
}

async function addLedgerIfMissing(transaction, db, order, reward) {
  const idempotencyKey = ledgerKey(order._id, reward.rewardType, reward.userId);
  const existing = await findOne(transaction.collection(LEDGERS), { idempotencyKey });
  if (existing) return { created: false, ledger: existing };
  const data = {
    idempotencyKey,
    userId: reward.userId,
    sourceOrderId: order._id,
    sourceOrderNo: String(order.orderNo || ""),
    rewardType: reward.rewardType,
    amountFen: reward.amountFen,
    status: "PENDING",
    description: reward.description,
    rewardRuleVersion: String(order.rewardRuleVersion || ""),
    ruleSnapshot: reward.ruleSnapshot || {},
    createdAt: db.serverDate(),
    settledAt: null
  };
  if (reward.directOrderIndex) data.directOrderIndex = reward.directOrderIndex;
  if (reward.regionSnapshot) data.regionSnapshot = reward.regionSnapshot;
  const result = await transaction.collection(LEDGERS).add({ data });
  return { created: true, ledger: Object.assign({ _id: result._id }, data) };
}

async function reserveDirectOrderIndex(transaction, db, referrerUserId) {
  const current = await findOne(transaction.collection(SEQUENCES), { _id: referrerUserId });
  const directEligibleOrderCount = Number(current && current.directEligibleOrderCount || 0) + 1;
  if (current) {
    await transaction.collection(SEQUENCES).doc(current._id).update({ data: { directEligibleOrderCount, updatedAt: db.serverDate() } });
  } else {
    await transaction.collection(SEQUENCES).add({ data: { _id: referrerUserId, userId: referrerUserId, directEligibleOrderCount, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
  }
  return directEligibleOrderCount;
}

async function getActiveRegionAgent(transaction, level, address) {
  const key = regionKey(level, address);
  if (!key) return null;
  return findOne(transaction.collection(REGION_AGENTS), { _id: key, status: "ACTIVE" });
}

async function findNearestUmbrellaWinner(transaction, ancestorUserIds, level) {
  for (let index = 0; index < ancestorUserIds.length; index += 1) {
    const userId = String(ancestorUserIds[index] || "").trim();
    if (!userId) continue;
    const user = await findOne(transaction.collection(USERS), { _id: userId });
    if (!isActiveParticipant(user)) continue;
    const profile = await findOne(transaction.collection(AGENT_PROFILES), { userId });
    if (profile && profile.identityLevel === level) {
      return { userId, identityLevel: profile.identityLevel, depth: index + 1 };
    }
  }
  return null;
}

async function writeOrderRewardState(transaction, db, order, rewardProcessing, umbrellaRewardProcessing) {
  const data = { updatedAt: db.serverDate() };
  if (rewardProcessing) data.rewardProcessing = setWholeObject(db, rewardProcessing);
  if (umbrellaRewardProcessing) {
    data.umbrellaRewardProcessing = setWholeObject(db, Object.assign({}, umbrellaRewardProcessing, { updatedAt: db.serverDate() }));
  }
  await transaction.collection(ORDERS).doc(order._id).update({
    data
  });
}

async function recordRewardsIfEligible({ db, order }) {
  const error = new Error("旧奖励规则已停用，V3奖励尚未启用");
  error.code = "LEGACY_REWARD_DISABLED";
  throw error;
  if (!order || order.status !== "RECEIVED") throw new Error("ORDER_NOT_RECEIVED");
  if (order.rewardRuleVersion === null) {
    return { eligible: false, created: [], existing: [], reason: "REWARD_RULE_VERSION_MISSING" };
  }
  if (!isPackageCashRewardOrder(order)) return { eligible: false, created: [], existing: [], reason: "NON_PACKAGE_CASH_REWARDS_DISABLED" };
  const eligibility = hasRewardConfig(order) ? getRewardEligibility(order.rewardConfigSnapshot) : null;
  if (!eligibility || (!eligibility.directEligible && !eligibility.cityEligible && !eligibility.provinceEligible)) {
    return { eligible: false, created: [], existing: [] };
  }
  const rewardRuleVersion = resolveRewardRuleVersion(order, await getRewardRules(db));
  const routedOrder = Object.assign({}, order, { rewardRuleVersion });
  const result = await runTransactionWithRetry(db, async (transaction) => {
    const created = [];
    const existing = [];
    const storedOrder = await findOne(transaction.collection(ORDERS), { _id: routedOrder._id });
    const currentOrder = storedOrder || routedOrder;
    let nextRewardProcessing = null;
    if (currentOrder.status !== "RECEIVED") throw new Error("ORDER_NOT_RECEIVED");
    const buyer = await findOne(transaction.collection(USERS), { openid: routedOrder.openid });
    if (!buyer) throw new Error("BUYER_NOT_FOUND");

    const directReferrer = buyer.referrerUserId ? await findOne(transaction.collection(USERS), { _id: buyer.referrerUserId }) : null;
    if (directReferrer && isActiveParticipant(directReferrer) && eligibility.directEligible && Number(routedOrder.rewardConfigSnapshot.rewardBaseFen) > 0) {
      const directKey = ledgerKey(routedOrder._id, "DIRECT_REWARD", buyer.referrerUserId);
      const directExisting = await findOne(transaction.collection(LEDGERS), { idempotencyKey: directKey });
      if (directExisting) {
        existing.push(directExisting);
      } else {
        const currentProcessing = currentOrder.rewardProcessing && typeof currentOrder.rewardProcessing === "object"
          ? currentOrder.rewardProcessing
          : {};
        let directOrderIndex = Number(currentProcessing.directOrderIndex) || 0;
        if (!directOrderIndex) {
          directOrderIndex = await reserveDirectOrderIndex(transaction, db, buyer.referrerUserId);
          if (storedOrder) {
            nextRewardProcessing = Object.assign({}, currentProcessing, { directOrderIndex, updatedAt: db.serverDate() });
          }
        }
        const directReward = calculateDirectReward({ order: routedOrder, referrerUserId: buyer.referrerUserId, directOrderIndex });
        if (directReward) {
          const item = await addLedgerIfMissing(transaction, db, routedOrder, directReward);
          (item.created ? created : existing).push(item.ledger);
        }
      }
    }

    if (rewardRuleVersion === REWARD_RULE_VERSION.V1_GEO_REGION) {
      const [cityAgent, provinceAgent] = await Promise.all([
        getActiveRegionAgent(transaction, "CITY", routedOrder.addressSnapshot),
        getActiveRegionAgent(transaction, "PROVINCE", routedOrder.addressSnapshot)
      ]);
      for (const reward of calculateRegionRewards({ order: routedOrder, cityAgent, provinceAgent })) {
        const item = await addLedgerIfMissing(transaction, db, routedOrder, reward);
        (item.created ? created : existing).push(item.ledger);
      }
      if (nextRewardProcessing) await writeOrderRewardState(transaction, db, routedOrder, nextRewardProcessing, null);
      return { eligible: true, created, existing, rewardRuleVersion, umbrellaPending: false };
    }

    const performanceRecord = await findOne(transaction.collection(PERFORMANCE_RECORDS), { orderId: routedOrder._id });
    if (!performanceRecord || !Array.isArray(performanceRecord.ancestorUserIds)) {
      await writeOrderRewardState(transaction, db, routedOrder, nextRewardProcessing, {
        status: "PENDING_COMPENSATION",
        reason: "PERFORMANCE_RECORD_NOT_FOUND",
        rewardRuleVersion
      });
      return { eligible: true, created, existing, rewardRuleVersion, umbrellaPending: true };
    }
    const [cityWinner, provinceWinner] = await Promise.all([
      findNearestUmbrellaWinner(transaction, performanceRecord.ancestorUserIds, "CITY"),
      findNearestUmbrellaWinner(transaction, performanceRecord.ancestorUserIds, "PROVINCE")
    ]);
    for (const reward of calculateUmbrellaRewards({ order: routedOrder, performanceRecord, cityWinner, provinceWinner })) {
      const item = await addLedgerIfMissing(transaction, db, routedOrder, reward);
      (item.created ? created : existing).push(item.ledger);
    }
    await writeOrderRewardState(transaction, db, routedOrder, nextRewardProcessing, { status: "COMPLETED", rewardRuleVersion });
    return { eligible: true, created, existing, rewardRuleVersion, umbrellaPending: false };
  }, { step: "record-order-rewards" });
  return result.result || result;
}

module.exports = { findNearestUmbrellaWinner, isActiveParticipant, isPackageCashRewardOrder, ledgerKey, regionKey, recordRewardsIfEligible };
