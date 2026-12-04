const { randomUUID } = require("node:crypto");
const { findOne, walletError } = require("./_shared/wallet-service");
const { normalizeAccountInfo } = require("./_shared/withdraw-service");
const { runTransactionWithRetry } = require("./_shared/transaction-retry");
const { bankVaultKey, sealBankAccount, openBankAccount } = require("./_shared/formal-bank-vault");

const COLLECTION = "v3FormalBankCards";
const DOMAIN = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const MAX_CARDS = 5;

async function readCardBook(source, userId) {
  const row = await findOne(source.collection(COLLECTION), { _id: userId });
  if (!row) return null;
  if (row.userId !== userId || row.domain !== DOMAIN.domain || row.fundDomain !== DOMAIN.fundDomain
    || row.isTestData !== false || !Array.isArray(row.cards)) throw walletError("BANK_CARD_SCOPE_INVALID", "银行卡资料暂不可用");
  return row;
}

function cardView({ id, revision, bankName, bankCardMasked }) {
  return { id, revision, bankName, bankCardMasked };
}

function bankCardReference(input) {
  if (typeof input?.bankCardId !== "string" || !/^[a-f0-9-]{36}$/.test(input.bankCardId)
    || !Number.isSafeInteger(input.bankCardRevision) || input.bankCardRevision < 1) {
    throw walletError("BANK_CARD_REQUIRED", "请选择已保存的银行卡");
  }
  return { id: input.bankCardId, revision: input.bankCardRevision };
}

async function resolveBankCard(source, userId, reference) {
  const card = (await readCardBook(source, userId))?.cards.find((item) => item.id === reference.id && item.revision === reference.revision);
  if (!card) throw walletError("BANK_CARD_CHANGED", "银行卡已变更，请重新选择");
  return normalizeAccountInfo(openBankAccount(card.encrypted, [userId, card.id, card.revision]));
}

async function manageBankCards(db, user, action, input) {
  bankVaultKey();
  if (user.participantStatus === "INACTIVE") throw walletError("PARTICIPANT_INACTIVE", "当前账号不能管理银行卡");
  const userId = user._id;
  if (action === "listBankCards") return { cards: ((await readCardBook(db, userId))?.cards || []).map(cardView) };
  const reference = input.bankCardId || action === "removeBankCard" ? bankCardReference(input) : null;
  const account = action === "saveBankCard" ? normalizeAccountInfo(input.accountInfo) : null;
  const id = reference?.id || randomUUID();
  const result = await runTransactionWithRetry(db, async (tx) => {
    const book = await readCardBook(tx, userId);
    const cards = book?.cards || [];
    const existing = cards.find((card) => card.id === id);
    if (reference && existing?.revision !== reference.revision) throw walletError("BANK_CARD_CHANGED", "银行卡已变更，请重新加载");
    if (account && !reference && cards.length >= MAX_CARDS) throw walletError("BANK_CARD_LIMIT", "最多保存五张银行卡");
    const next = cards.filter((card) => card.id !== id);
    if (account) {
      const revision = (existing?.revision || 0) + 1;
      next.push({ id, revision, bankName: account.bankName, bankCardMasked: `**** ${account.bankCardNo.slice(-4)}`,
        encrypted: sealBankAccount(account, [userId, id, revision]) });
    }
    const collection = tx.collection(COLLECTION);
    const data = { cards: next, updatedAt: db.serverDate() };
    if (!book) await collection.add({ data: { ...DOMAIN, ...data, _id: userId, userId } });
    else {
      const update = await collection.doc(userId).update({ data });
      if (update?.stats && update.stats.updated !== 1) throw walletError("BANK_CARD_CHANGED", "银行卡已变更，请重新加载");
    }
    return { cards: next.map(cardView), selectedCardId: account ? id : "" };
  }, { step: "v3-formal-bank-cards" });
  return result?.result ?? result;
}

module.exports = { manageBankCards, bankCardReference, resolveBankCard };
