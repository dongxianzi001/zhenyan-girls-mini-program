const assert = require("assert");
const { executeAction } = require("../../cloudfunctions/initTestEnvironment/lib/actions");
async function main() {
  let accessed = false;
  const base = { diagnostic: { resolvedEnvId: "zhenyan-test-d2grtc0azb3718b06" }, getDatabase() { accessed = true; throw Error("unexpected database access"); } };
  for (const action of ["resetTestData", "seedTestData", "prepareStructure", "removeSettlementTestReward", "createSettlementTestReward", "prepareUpgradeTestScenario"]) {
    await assert.rejects(executeAction({ ...base, action, confirmation: "anything" }), (error) => error.code === "TEST_MAINTENANCE_DISABLED");
  }
  assert.strictEqual(accessed, false);
  const status = await executeAction({ ...base, action: "diagnoseEnvironment" });
  assert.strictEqual(status.isAllowedTestEnvironment, true);
  console.log("TEST initializer write actions reject before database access");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
