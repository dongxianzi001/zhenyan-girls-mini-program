export const SETTLEMENT_TEST_ENV_ID = "zhenyan-test-d2grtc0azb3718b06";

export function isTestToolsEnvironment(environment) {
  return Boolean(
    environment
    && environment.valid === true
    && environment.environmentName === "test"
    && environment.envId === SETTLEMENT_TEST_ENV_ID
  );
}
