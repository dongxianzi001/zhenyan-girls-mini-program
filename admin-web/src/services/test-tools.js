import { adminEnvironment } from "../config/environment";
import { isTestToolsEnvironment } from "../config/test-tools-policy";
import { UPGRADE_MAX_CHUNKS, UPGRADE_MAX_RECOVERY_RETRIES, isRetryableUpgradeError, upgradeChunkCooldownMs, upgradeRetryCooldownMs } from "../config/upgrade-test-policy";
import { callCloudFunction } from "./cloud";

const CREATE_CONFIRMATION = "CREATE_TEST_SETTLEMENT_REWARD";
const PREPARE_REPLACEMENT_CONFIRMATION = "PREPARE_REPLACEMENT_TEST_SCENARIO";
const CREATE_INACTIVE_TRAVERSAL_CONFIRMATION = "CREATE_INACTIVE_TRAVERSAL_TEST_ORDER";
const PREPARE_UPGRADE_CONFIRMATION = "PREPARE_UPGRADE_TEST_SCENARIO";

function assertTestToolsEnvironment() {
  if (isTestToolsEnvironment(adminEnvironment)) return;
  const error = new Error("生产环境禁止执行测试工具");
  error.code = "PRODUCTION_ENVIRONMENT_FORBIDDEN";
  throw error;
}

export function createSettlementTestReward(userId, amountFen, scenarioKey) {
  assertTestToolsEnvironment();
  return callCloudFunction("initTestEnvironment", {
    action: "createSettlementTestReward",
    confirmation: CREATE_CONFIRMATION,
    userId,
    amountFen,
    scenarioKey
  });
}

export function prepareReplacementTestScenario(anchorUserId) {
  assertTestToolsEnvironment();
  return callCloudFunction("initTestEnvironment", {
    action: "prepareReplacementTestScenario",
    confirmation: PREPARE_REPLACEMENT_CONFIRMATION,
    anchorUserId
  });
}

export function createInactiveTraversalTestOrder() {
  assertTestToolsEnvironment();
  return callCloudFunction("initTestEnvironment", {
    action: "createInactiveTraversalTestOrder",
    confirmation: CREATE_INACTIVE_TRAVERSAL_CONFIRMATION
  });
}

export function prepareUpgradeTestScenario(scenarioKey) {
  assertTestToolsEnvironment();
  return callCloudFunction("initTestEnvironment", {
    action: "prepareUpgradeTestScenario",
    confirmation: PREPARE_UPGRADE_CONFIRMATION,
    scenarioKey
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function completeUpgradeTestScenario(scenarioKey, onProgress, onRetry) {
  let completedChunks = 0;
  let recoveryRetries = 0;
  while (completedChunks < UPGRADE_MAX_CHUNKS) {
    try {
      const result = await prepareUpgradeTestScenario(scenarioKey);
      recoveryRetries = 0;
      completedChunks += 1;
      if (typeof onProgress === "function") onProgress(result);
      if (result.scenarioCompleted === true) return result;
      await wait(upgradeChunkCooldownMs());
    } catch (error) {
      if (!isRetryableUpgradeError(error) || recoveryRetries >= UPGRADE_MAX_RECOVERY_RETRIES) throw error;
      recoveryRetries += 1;
      if (typeof onRetry === "function") onRetry(error, recoveryRetries);
      await wait(upgradeRetryCooldownMs());
    }
  }
  const error = new Error("测试场景分段执行次数超出安全上限，请重新点击继续");
  error.code = "UPGRADE_TEST_CHUNK_LIMIT_REACHED";
  throw error;
}
