// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { validFormalDirectCredit, readFormalDirectEvidence, findFormalRow: find } = require("./v3-formal-direct-source");
const { runTransactionWithRetry } = require("./transaction-retry");
const { walletError } = require("./wallet-service");

const FUND = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const isFormal = (row) => row && row.domain === FUND.domain
  && row.fundDomain === FUND.fundDomain && row.isTestData === false;
const validBalance = (amount) => Number.isSafeInteger(amount) && amount >= 0;

function unverified() {
  return walletError("V3_FORMAL_CREDIT_UNVERIFIED", "正式奖励来源或金额不一致");
}

// The worker supplies a persisted settlement item. Amount, recipient, and
// source come from server records and are verified before any write.
async function postFormalDirectSettlementItem({ db, runId, itemId, postingIndex }) {
  return transactFormalDirectWallet({ db, runId, itemId, postingIndex });
}

async function creditFormalDirectWallet({ db, creditId }) {
  if (typeof creditId !== "string" || !creditId) throw unverified();
  return transactFormalDirectWallet({ db, creditId });
}

async function transactFormalDirectWallet({ db, creditId, runId, itemId, postingIndex }) {
  const execute = async (tx) => {
    const previous = creditId ? await find(tx, "v3FormalSettlementCredits", creditId) : null;
    if (creditId && !isFormal(previous)) throw unverified();
    const run = await find(tx, "v3FormalSettlementRuns", creditId ? previous.runId : runId);
    const item = await find(tx, "v3FormalSettlementItems", creditId ? previous.itemId : itemId);
    if (!isFormal(run) || !isFormal(item) || item.type !== "DIRECT" || item.runId !== run._id
      || run.status !== "SETTLEMENT_COMPLETE" || run.snapshotVerified !== true
      || typeof item.sourceId !== "string" || !item.sourceId.startsWith("ORDER_RECEIVED:")) {
      throw unverified();
    }
    const expectedCreditId = `V3_FORMAL_CREDIT:V3_FORMAL_DIRECT:${item.sourceId}`;
    const existing = creditId ? previous : await find(tx, "v3FormalSettlementCredits", expectedCreditId);
    const credit = existing || {
      ...FUND, _id: expectedCreditId, status: "SETTLED", runId: run._id, itemId: item._id,
      rewardId: item.rewardId, type: item.type, sourceId: item.sourceId,
      beneficiaryMemberId: item.beneficiaryMemberId, amountFen: item.amountFen, ruleVersion: item.ruleVersion,
      itemHash: item.itemHash, settledAt: new Date()
    };
    const event = await find(tx, "v3EconomicEvents", credit.sourceId);
    const source = await readFormalDirectEvidence(tx, event);
    if (!validFormalDirectCredit({ ...source, run, item, credit })) {
      throw unverified();
    }
    const trackProgress = postingIndex !== undefined;
    if (trackProgress && (postingIndex !== item.index || item._id !== `${run._id}:ITEM:${postingIndex}`
      || !Number.isSafeInteger(run.postedNextIndex) || run.postedNextIndex < postingIndex || run.postedNextIndex > run.itemCount
      || !validBalance(run.postedTotalFen) || !validBalance(run.totalFen) || run.postedTotalFen > run.totalFen
      || run.walletPostingStatus !== (run.postedNextIndex === run.itemCount ? "COMPLETE" : "PENDING"))) {
      throw walletError("V3_FORMAL_DIRECT_WEEK_CONFLICT", "正式周结入账进度异常");
    }
    async function advancePosting() {
      if (!trackProgress || postingIndex < run.postedNextIndex) return;
      const postedNextIndex = postingIndex + 1;
      const postedTotalFen = run.postedTotalFen + credit.amountFen;
      const complete = postedNextIndex === run.itemCount;
      if (!validBalance(postedTotalFen) || postedTotalFen > run.totalFen || (complete && postedTotalFen !== run.totalFen)) {
        throw walletError("V3_FORMAL_DIRECT_WEEK_CONFLICT", "正式周结入账金额与快照不一致");
      }
      const at = db.serverDate();
      const updated = await tx.collection("v3FormalSettlementRuns").doc(run._id).update({ data: {
        postedNextIndex, postedTotalFen, walletPostingStatus: complete ? "COMPLETE" : "PENDING",
        walletPostedAt: complete ? at : null, updatedAt: at
      } });
      if (updated?.stats && updated.stats.updated !== 1) throw walletError("V3_FORMAL_DIRECT_WEEK_CONFLICT", "正式周结入账进度更新失败");
    }
    const posted = await applyFormalWalletCredit({ tx, db, credit, beneficiary: source.beneficiary, existing });
    if (trackProgress && postingIndex < run.postedNextIndex && posted.created) {
      throw walletError("V3_FORMAL_WALLET_ENTRY_INVALID", "正式入账流水缺失");
    }
    await advancePosting();
    return posted;
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-formal-direct-credit" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-formal-direct-credit-recheck" });
  }
  return result?.result ?? result;
}
// Callers must validate the reward and beneficiary in this same transaction.
async function applyFormalWalletCredit({ tx, db, credit, beneficiary, existing }) {
  const walletId = `V3_FORMAL_WALLET:${beneficiary._id}`;
  const entryId = `V3_FORMAL_WALLET_ENTRY:${credit._id}`;
  const wallet = await find(tx, "v3FormalWallets", walletId);
  const entry = await find(tx, "v3FormalWalletEntries", entryId);
  if (wallet && (!isFormal(wallet) || wallet.memberId !== beneficiary._id || wallet.userId !== beneficiary.userId
    || !validBalance(wallet.availableBalanceFen) || !validBalance(wallet.frozenBalanceFen))) {
    throw walletError("V3_FORMAL_WALLET_INVALID", "正式钱包记录异常");
  }
  if (entry) {
    if (!existing || !wallet || !isFormal(entry) || entry.type !== "REWARD_CREDIT" || entry.walletId !== walletId
      || entry.memberId !== beneficiary._id || entry.userId !== beneficiary.userId || entry.rewardType !== credit.type
      || entry.creditId !== credit._id || entry.amountFen !== credit.amountFen
      || entry.itemHash !== credit.itemHash || !validBalance(entry.beforeAvailableFen)
      || !validBalance(entry.afterAvailableFen) || entry.afterAvailableFen - entry.beforeAvailableFen !== credit.amountFen) {
      throw walletError("V3_FORMAL_WALLET_ENTRY_INVALID", "正式入账流水异常");
    }
    return { created: false, creditId: credit._id, walletId, entryId };
  }
  // A successful credit creates its ledger entry and changes the balance in
  // the same transaction. Recreating a missing entry could credit money twice.
  if (existing) throw walletError("V3_FORMAL_WALLET_ENTRY_INVALID", "正式结算凭据缺少钱包流水，请核对账本");
  const beforeAvailableFen = wallet ? wallet.availableBalanceFen : 0;
  const afterAvailableFen = beforeAvailableFen + credit.amountFen;
  if (!validBalance(afterAvailableFen)) throw walletError("V3_FORMAL_WALLET_INVALID", "正式钱包金额超出范围");
  const at = db.serverDate();
  await tx.collection("v3FormalSettlementCredits").add({ data: credit });
  await tx.collection("v3FormalWalletEntries").add({ data: { ...FUND, _id: entryId, walletId, memberId: beneficiary._id, userId: beneficiary.userId,
    type: "REWARD_CREDIT", rewardType: credit.type, creditId: credit._id, itemHash: credit.itemHash, amountFen: credit.amountFen,
    beforeAvailableFen, afterAvailableFen, createdAt: at } });
  if (wallet) {
    const updated = await tx.collection("v3FormalWallets").doc(walletId).update({ data: { availableBalanceFen: afterAvailableFen, updatedAt: at } });
    if (updated?.stats && updated.stats.updated !== 1) throw walletError("V3_FORMAL_WALLET_INVALID", "正式钱包更新失败");
  } else {
    await tx.collection("v3FormalWallets").add({ data: { ...FUND, _id: walletId, memberId: beneficiary._id,
      userId: beneficiary.userId, availableBalanceFen: afterAvailableFen, frozenBalanceFen: 0, createdAt: at, updatedAt: at } });
  }
  return { created: true, creditId: credit._id, walletId, entryId };
}

module.exports = { creditFormalDirectWallet, postFormalDirectSettlementItem, applyFormalWalletCredit };
