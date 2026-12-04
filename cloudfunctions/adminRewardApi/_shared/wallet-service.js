// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const USERS = "users";
const LEDGERS = "rewardLedgers";
const WALLETS = "wallets";
const WALLET_RECORDS = "walletRecords";
const QUARTER_SETTLEMENTS = "quarterSettlements";

function walletError(code, message) {
  const error = new Error(message);
  error.isBusinessError = true;
  error.code = code;
  return error;
}

function asPositiveFen(value) {
  const amountFen = Number(value);
  if (!Number.isInteger(amountFen) || amountFen <= 0) {
    throw walletError("INVALID_WALLET_AMOUNT", "金额必须为大于零的整数分");
  }
  return amountFen;
}

async function findOne(collection, query) {
  const result = await collection.where(query).limit(1).get();
  return result.data[0] || null;
}

async function ensureWallet(transaction, db, userId) {
  const current = await findOne(transaction.collection(WALLETS), { userId });
  if (current) return current;

  const data = {
    _id: `WALLET:${userId}`,
    userId,
    availableBalanceFen: 0,
    frozenBalanceFen: 0,
    createdAt: db.serverDate(),
    updatedAt: db.serverDate()
  };
  const created = await transaction.collection(WALLETS).add({ data });
  return Object.assign({}, data, { _id: created._id || data._id });
}

function settlementKey(ledgerId) {
  return `SETTLE_REWARD:${ledgerId}`;
}

async function settleRewardLedger({ db, ledgerId, createAudit }) {
  if (!ledgerId) throw walletError("INVALID_REQUEST", "奖励流水参数无效");
  const result = await db.runTransaction(async (transaction) => {
    const ledger = await findOne(transaction.collection(LEDGERS), { _id: ledgerId });
    if (!ledger) throw walletError("REWARD_LEDGER_NOT_FOUND", "奖励流水不存在");
    throw walletError("REWARD_SOURCE_UNVERIFIED", "奖励结算暂未开放，等待资金域核验");

    const idempotencyKey = settlementKey(ledger._id);
    const existingRecord = await findOne(transaction.collection(WALLET_RECORDS), { idempotencyKey });
    if (existingRecord) {
      const wallet = await findOne(transaction.collection(WALLETS), { _id: existingRecord.walletId });
      return { created: false, ledger, wallet, record: existingRecord };
    }
    if (ledger.status === "SETTLED") {
      throw walletError("REWARD_SETTLEMENT_INCONSISTENT", "奖励已结算，但未找到对应钱包流水");
    }
    if (ledger.status !== "PENDING") {
      throw walletError("REWARD_LEDGER_NOT_SETTLEABLE", "当前奖励流水不可结算");
    }
    const amountFen = asPositiveFen(ledger.amountFen);
    const user = await findOne(transaction.collection(USERS), { _id: ledger.userId });
    if (!user) throw walletError("USER_NOT_FOUND", "奖励所属用户不存在");

    const wallet = await ensureWallet(transaction, db, ledger.userId);
    const beforeAvailableFen = Number(wallet.availableBalanceFen || 0);
    const afterAvailableFen = beforeAvailableFen + amountFen;
    const recordData = {
      idempotencyKey,
      userId: ledger.userId,
      walletId: wallet._id,
      recordType: "REWARD_SETTLE",
      direction: "IN",
      amountFen,
      beforeAvailableFen,
      afterAvailableFen,
      sourceType: "REWARD_LEDGER",
      sourceId: ledger._id,
      description: ledger.description || "奖励结算入账",
      createdAt: db.serverDate()
    };

    await transaction.collection(LEDGERS).doc(ledger._id).update({ data: { status: "SETTLED", settledAt: db.serverDate(), updatedAt: db.serverDate() } });
    await transaction.collection(WALLETS).doc(wallet._id).update({ data: { availableBalanceFen: afterAvailableFen, updatedAt: db.serverDate() } });
    const created = await transaction.collection(WALLET_RECORDS).add({ data: recordData });

    if (ledger.rewardType === "TEAM_REWARD" && ledger.sourceQuarterSettlementId) {
      const settlement = await findOne(transaction.collection(QUARTER_SETTLEMENTS), { _id: ledger.sourceQuarterSettlementId });
      if (settlement && settlement.status === "GENERATED") {
        await transaction.collection(QUARTER_SETTLEMENTS).doc(settlement._id).update({ data: { status: "SETTLED", settledAt: db.serverDate(), updatedAt: db.serverDate() } });
      }
    }
    const record = Object.assign({}, recordData, { _id: created._id });
    if (createAudit) await transaction.collection("adminAuditLogs").add({ data: createAudit({ ledger, wallet, record, beforeAvailableFen, afterAvailableFen }) });
    return {
      created: true,
      ledger: Object.assign({}, ledger, { status: "SETTLED" }),
      wallet: Object.assign({}, wallet, { availableBalanceFen: afterAvailableFen }),
      record
    };
  });
  return result.result || result;
}

async function adjustWallet({ db, userId, direction, amountFen, description, requestId, createAudit }) {
  throw walletError("REWARD_SOURCE_UNVERIFIED", "钱包调整暂未开放，等待资金域核验");
  if (!userId || !requestId) throw walletError("INVALID_REQUEST", "钱包调整参数无效");
  if (!/^[A-Za-z0-9:_-]{1,100}$/.test(requestId)) throw walletError("INVALID_REQUEST", "调整请求标识无效");
  if (!['IN', 'OUT'].includes(direction)) throw walletError("INVALID_WALLET_DIRECTION", "钱包调整方向无效");
  const amount = asPositiveFen(amountFen);
  const note = String(description || "").trim();
  if (!note || note.length > 200) throw walletError("INVALID_ADJUSTMENT_DESCRIPTION", "请填写不超过200字的调整说明");

  const result = await db.runTransaction(async (transaction) => {
    const idempotencyKey = `ADMIN_ADJUST:${requestId}`;
    const existingRecord = await findOne(transaction.collection(WALLET_RECORDS), { idempotencyKey });
    if (existingRecord) {
      const wallet = await findOne(transaction.collection(WALLETS), { _id: existingRecord.walletId });
      return { created: false, wallet, record: existingRecord };
    }
    const user = await findOne(transaction.collection(USERS), { _id: userId });
    if (!user) throw walletError("USER_NOT_FOUND", "用户不存在");
    const wallet = await ensureWallet(transaction, db, userId);
    const beforeAvailableFen = Number(wallet.availableBalanceFen || 0);
    if (direction === "OUT" && beforeAvailableFen < amount) throw walletError("INSUFFICIENT_WALLET_BALANCE", "可用余额不足，不能扣减");
    const afterAvailableFen = direction === "IN" ? beforeAvailableFen + amount : beforeAvailableFen - amount;
    const recordData = {
      idempotencyKey,
      userId,
      walletId: wallet._id,
      recordType: "ADMIN_ADJUST",
      direction,
      amountFen: amount,
      beforeAvailableFen,
      afterAvailableFen,
      sourceType: "ADMIN",
      sourceId: requestId,
      description: note,
      createdAt: db.serverDate()
    };
    await transaction.collection(WALLETS).doc(wallet._id).update({ data: { availableBalanceFen: afterAvailableFen, updatedAt: db.serverDate() } });
    const created = await transaction.collection(WALLET_RECORDS).add({ data: recordData });
    const record = Object.assign({}, recordData, { _id: created._id });
    if (createAudit) await transaction.collection("adminAuditLogs").add({ data: createAudit({ wallet, record, beforeAvailableFen, afterAvailableFen }) });
    return { created: true, wallet: Object.assign({}, wallet, { availableBalanceFen: afterAvailableFen }), record };
  });
  return result.result || result;
}

module.exports = {
  walletError,
  findOne,
  ensureWallet,
  settlementKey,
  settleRewardLedger,
  adjustWallet
};
