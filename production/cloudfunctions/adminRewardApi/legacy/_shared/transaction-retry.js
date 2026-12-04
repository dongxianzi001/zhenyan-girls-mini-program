// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const DEFAULT_MAX_ATTEMPTS = 4;
const RETRY_DELAYS_MS = [50, 150, 350, 800];

function errorText(error) {
  return [error && error.code, error && error.errCode, error && error.name, error && error.message, error && error.errMsg]
    .filter(Boolean)
    .map(String)
    .join(" ");
}

function normalizeTransactionErrorCode(error) {
  const value = errorText(error);
  if (value.includes("ResourceUnavailable.TransactionBusy") || /(?:^|[^A-Za-z])TransactionBusy(?:$|[^A-Za-z])/.test(value)) {
    return "TRANSACTION_BUSY";
  }
  if (value.includes("ResourceUnavailable.TransactionConflict")
    || /(?:^|[^A-Za-z])TransactionConflict(?:$|[^A-Za-z])/.test(value)
    || value.split(/\s+/).includes("DATABASE_TRANSACTION_CONFLICT")) {
    return "TRANSACTION_CONFLICT";
  }
  return "";
}

function isRetryableTransactionError(error) {
  return Boolean(normalizeTransactionErrorCode(error));
}

function transactionErrorCode(error) {
  return normalizeTransactionErrorCode(error)
    || String(error && (error.code || error.errCode || error.message) || "TRANSACTION_FAILED").slice(0, 100);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runTransactionWithRetry(db, callback, options = {}) {
  const maxAttempts = Number(options.maxAttempts) > 0 ? Number(options.maxAttempts) : DEFAULT_MAX_ATTEMPTS;
  const wait = options.sleep || sleep;
  const random = options.random || Math.random;
  const logger = options.logger === undefined ? console : options.logger;
  const step = String(options.step || "transaction");
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await db.runTransaction(callback);
    } catch (error) {
      const normalizedCode = normalizeTransactionErrorCode(error);
      if (!normalizedCode) throw error;
      if (attempt >= maxAttempts) {
        const exhausted = new Error(normalizedCode);
        exhausted.code = normalizedCode;
        exhausted.transactionStep = step;
        throw exhausted;
      }
      const baseDelay = RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)];
      const jitter = Math.floor(random() * Math.max(20, Math.floor(baseDelay / 4)));
      if (logger && typeof logger.warn === "function") logger.warn("[transaction-retry]", { step, attempt, nextAttempt: attempt + 1, normalizedCode });
      await wait(baseDelay + jitter);
    }
  }
  throw new Error("TRANSACTION_RETRY_EXHAUSTED");
}

module.exports = { DEFAULT_MAX_ATTEMPTS, normalizeTransactionErrorCode, isRetryableTransactionError, transactionErrorCode, runTransactionWithRetry };
