export const UPGRADE_CHUNK_COOLDOWN_MIN_MS = 1500;
export const UPGRADE_CHUNK_COOLDOWN_MAX_MS = 2500;
export const UPGRADE_RETRY_COOLDOWN_MIN_MS = 2000;
export const UPGRADE_RETRY_COOLDOWN_MAX_MS = 3000;
export const UPGRADE_MAX_RECOVERY_RETRIES = 2;
export const UPGRADE_MAX_CHUNKS = 20;

const RETRYABLE_REASONS = new Set(["TRANSACTION_BUSY", "TRANSACTION_CONFLICT"]);

function randomDelay(minimum, maximum, random) {
  const sample = Math.max(0, Math.min(0.999999, Number(random()) || 0));
  return minimum + Math.floor(sample * (maximum - minimum + 1));
}

export function upgradeChunkCooldownMs(random = Math.random) {
  return randomDelay(UPGRADE_CHUNK_COOLDOWN_MIN_MS, UPGRADE_CHUNK_COOLDOWN_MAX_MS, random);
}

export function upgradeRetryCooldownMs(random = Math.random) {
  return randomDelay(UPGRADE_RETRY_COOLDOWN_MIN_MS, UPGRADE_RETRY_COOLDOWN_MAX_MS, random);
}

export function isRetryableUpgradeError(error) {
  return Boolean(error
    && error.code === "UPGRADE_TEST_TRANSACTION_RETRYABLE"
    && error.retryable === true
    && RETRYABLE_REASONS.has(error.reason));
}
