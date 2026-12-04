// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const TEST_ENV_ID = "zhenyan-test-d2grtc0azb3718b06";

// Environment is supplied by the function runtime, never by the event payload.
function isTestRuntime(runtimeEnv, runtimeContext) {
  const env = runtimeEnv || {};
  const context = runtimeContext || {};
  const values = [env.TCB_ENV, env.SCF_NAMESPACE, context.namespace]
    .map((value) => typeof value === "string" ? value.trim() : "")
    .filter(Boolean);
  return values.length > 0 && values.every((value) => value === TEST_ENV_ID);
}

module.exports = { TEST_ENV_ID, isTestRuntime };
