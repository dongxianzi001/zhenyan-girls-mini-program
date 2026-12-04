const { environmentError } = require("./constants");
const { assertTestAdministrator } = require("./admin");
const { assertResolvedEnvironment, diagnoseEnvironment } = require("./environment");
const {
  getTestEnvironmentStatus,
  prepareStructure,
  resetTestData,
  seedTestData
} = require("./initializer");
const { createSettlementTestReward, removeSettlementTestReward } = require("./settlement-test-reward");
const { prepareReplacementTestScenario } = require("./replacement-test-scenario");
const { createInactiveTraversalTestOrder } = require("./inactive-traversal-test");
const { prepareUpgradeTestScenario } = require("./upgrade-test-scenario");

async function executeAction(options) {
  const action = String(options.action || "status");
  const diagnostic = options.diagnostic || {};
  const envId = diagnostic.resolvedEnvId;

  if (action === "diagnoseEnvironment") return diagnoseEnvironment(diagnostic);
  assertResolvedEnvironment(diagnostic);

  // Keep the locally deployable entry aligned with the TEST quarantine. The
  // legacy maintenance actions may overwrite or delete historical records.
  if (action !== "status") throw environmentError("TEST_MAINTENANCE_DISABLED", "TEST 维护写入暂未开放");

  const db = options.getDatabase();
  if (["createSettlementTestReward", "removeSettlementTestReward", "prepareReplacementTestScenario", "createInactiveTraversalTestOrder", "prepareUpgradeTestScenario"].includes(action)) {
    const identity = typeof options.getIdentity === "function" ? await options.getIdentity() : {};
    await assertTestAdministrator(db, identity);
  }
  if (action === "prepareStructure") return prepareStructure({ db, envId });
  if (action === "seedTestData") return seedTestData({ db, envId, confirmation: options.confirmation });
  if (action === "status") return getTestEnvironmentStatus({ db, envId });
  if (action === "resetTestData") return resetTestData({ db, envId, confirmation: options.confirmation });
  if (action === "createSettlementTestReward") {
    return createSettlementTestReward({
      db,
      envId,
      confirmation: options.confirmation,
      userId: options.userId,
      amountFen: options.amountFen,
      scenarioKey: options.scenarioKey
    });
  }
  if (action === "removeSettlementTestReward") {
    return removeSettlementTestReward({ db, envId, confirmation: options.confirmation, userId: options.userId, scenarioKey: options.scenarioKey });
  }
  if (action === "prepareReplacementTestScenario") {
    return prepareReplacementTestScenario({ db, envId, confirmation: options.confirmation, anchorUserId: options.anchorUserId });
  }
  if (action === "createInactiveTraversalTestOrder") {
    return createInactiveTraversalTestOrder({ db, envId, confirmation: options.confirmation });
  }
  if (action === "prepareUpgradeTestScenario") {
    return prepareUpgradeTestScenario({ db, envId, confirmation: options.confirmation, scenarioKey: options.scenarioKey });
  }
  throw environmentError("INVALID_ACTION", "Unsupported test environment action");
}

module.exports = { executeAction };
