const assert = require("assert");
const { createSettlementTestReward, removeSettlementTestReward } = require("../../cloudfunctions/initTestEnvironment/lib/settlement-test-reward");
const { PRODUCTION_ENV_ID } = require("../../cloudfunctions/initTestEnvironment/lib/constants");
async function main() {
  let touched = false;
  const db = new Proxy({}, { get() { touched = true; throw new Error("unexpected database access"); } });
  await assert.rejects(createSettlementTestReward({ db, envId: "zhenyan-test-d2grtc0azb3718b06", confirmation: "CREATE_TEST_SETTLEMENT_REWARD", userId: "test", amountFen: 100 }),
    (error) => error.code === "SETTLEMENT_TEST_REWARD_DISABLED");
  await assert.rejects(removeSettlementTestReward({ db, envId: "zhenyan-test-d2grtc0azb3718b06", confirmation: "REMOVE_TEST_SETTLEMENT_REWARD", userId: "test" }),
    (error) => error.code === "SETTLEMENT_TEST_REWARD_DISABLED");
  for (const action of [createSettlementTestReward, removeSettlementTestReward]) {
    await assert.rejects(action({ db, envId: PRODUCTION_ENV_ID }), (error) => error.code === "PRODUCTION_ENVIRONMENT_FORBIDDEN");
    await assert.rejects(action({ db, envId: "unrelated-env" }), (error) => error.code === "TEST_ENVIRONMENT_NOT_ALLOWED");
  }
  assert.strictEqual(touched, false);
  console.log("Legacy TEST reward is rejected before database access");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
