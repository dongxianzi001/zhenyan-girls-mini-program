const TEST_ENV_ID = "zhenyan-test-d2grtc0azb3718b06";
const PRODUCTION_ENV_ID = "cloud1-d0gg4j781065160fc";
const SEED_NAMESPACE = "ZHENYAN_TEST_V21";
const SEED_VERSION = "2026-08-29-v1";
const SEED_CONFIRMATION = "SEED_ZHENYAN_TEST_V21";
const RESET_CONFIRMATION = "RESET_ZHENYAN_TEST_SEED";
const CREATE_SETTLEMENT_REWARD_CONFIRMATION = "CREATE_TEST_SETTLEMENT_REWARD";
const REMOVE_SETTLEMENT_REWARD_CONFIRMATION = "REMOVE_TEST_SETTLEMENT_REWARD";
const SETTLEMENT_TEST_NAMESPACE = "SETTLEMENT_TEST";
const MAX_SETTLEMENT_TEST_REWARD_FEN = 1000000;
const PREPARE_REPLACEMENT_CONFIRMATION = "PREPARE_REPLACEMENT_TEST_SCENARIO";
const REPLACEMENT_TEST_NAMESPACE = "REPLACEMENT_TEST";
const CREATE_INACTIVE_TRAVERSAL_CONFIRMATION = "CREATE_INACTIVE_TRAVERSAL_TEST_ORDER";
const INACTIVE_TRAVERSAL_TEST_NAMESPACE = "INACTIVE_TRAVERSAL_TEST";
const PREPARE_UPGRADE_CONFIRMATION = "PREPARE_UPGRADE_TEST_SCENARIO";
const UPGRADE_TEST_NAMESPACE = "UPGRADE_TEST";

const COLLECTIONS = Object.freeze([
  "users",
  "addresses",
  "categories",
  "products",
  "orders",
  "systemSettings",
  "homeConfigs",
  "referralCandidates",
  "referralRelations",
  "performanceRecords",
  "agentProfiles",
  "agentLevelRecords",
  "quarterlyPerformance",
  "directRewardSequences",
  "rewardLedgers",
  "quarterSettlements",
  "wallets",
  "walletRecords",
  "withdrawRequests",
  "adminAuditLogs",
  "replacementRecords",
  "paymentTransactionClaims",
  "regionAgents"
]);

function environmentError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.isBusinessError = true;
  return error;
}

function assertTestEnvironment(envId) {
  const current = String(envId || "").trim();
  if (current === PRODUCTION_ENV_ID) {
    throw environmentError("PRODUCTION_ENVIRONMENT_FORBIDDEN", "生产环境禁止运行测试初始化工具");
  }
  if (!current) {
    throw environmentError("CLOUD_ENVIRONMENT_NOT_DETECTED", "未识别到当前 CloudBase 环境，初始化已拒绝");
  }
  if (current !== TEST_ENV_ID) {
    throw environmentError("TEST_ENVIRONMENT_NOT_ALLOWED", "当前环境不是获准的臻颜少女测试环境");
  }
  return current;
}

module.exports = {
  COLLECTIONS,
  CREATE_INACTIVE_TRAVERSAL_CONFIRMATION,
  CREATE_SETTLEMENT_REWARD_CONFIRMATION,
  MAX_SETTLEMENT_TEST_REWARD_FEN,
  INACTIVE_TRAVERSAL_TEST_NAMESPACE,
  PREPARE_UPGRADE_CONFIRMATION,
  PREPARE_REPLACEMENT_CONFIRMATION,
  PRODUCTION_ENV_ID,
  REMOVE_SETTLEMENT_REWARD_CONFIRMATION,
  RESET_CONFIRMATION,
  REPLACEMENT_TEST_NAMESPACE,
  SEED_CONFIRMATION,
  SEED_NAMESPACE,
  SEED_VERSION,
  SETTLEMENT_TEST_NAMESPACE,
  TEST_ENV_ID,
  UPGRADE_TEST_NAMESPACE,
  assertTestEnvironment,
  environmentError
};
