const {
  PRODUCTION_ENV_ID,
  TEST_ENV_ID,
  assertTestEnvironment,
  environmentError
} = require("./constants");

const ALLOWED_ENVIRONMENTS = Object.freeze([TEST_ENV_ID, PRODUCTION_ENV_ID]);

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function safeFunctionName(processEnv, runtimeContext, parsedContext) {
  const candidates = [
    processEnv.SCF_FUNCTIONNAME,
    runtimeContext.function_name,
    runtimeContext.functionName,
    parsedContext.function_name,
    parsedContext.functionName
  ];
  const found = candidates.map(text).find((value) => /^[A-Za-z0-9_-]{1,64}$/.test(value));
  return found || "initTestEnvironment";
}

function resolveRuntimeEnvironment(options = {}) {
  const processEnv = options.processEnv || {};
  const runtimeContext = options.runtimeContext || {};
  const parsedContext = options.parsedContext || {};
  const candidates = [
    ["TCB_ENV", processEnv.TCB_ENV],
    ["context.namespace", runtimeContext.namespace],
    ["SCF_NAMESPACE", processEnv.SCF_NAMESPACE],
    ["parseContext.namespace", parsedContext.namespace]
  ];
  let rejectedSource = "";

  for (const [source, rawValue] of candidates) {
    const candidate = text(rawValue);
    if (!candidate) continue;
    if (ALLOWED_ENVIRONMENTS.includes(candidate)) {
      return {
        resolvedEnvId: candidate,
        source,
        candidateRejected: Boolean(rejectedSource),
        rejectedSource,
        functionName: safeFunctionName(processEnv, runtimeContext, parsedContext)
      };
    }
    if (!rejectedSource) rejectedSource = source;
  }

  return {
    resolvedEnvId: "",
    source: rejectedSource || "unresolved",
    candidateRejected: Boolean(rejectedSource),
    rejectedSource,
    functionName: safeFunctionName(processEnv, runtimeContext, parsedContext)
  };
}

function assertResolvedEnvironment(diagnostic) {
  if (diagnostic && diagnostic.resolvedEnvId) {
    return assertTestEnvironment(diagnostic.resolvedEnvId);
  }
  if (diagnostic && diagnostic.candidateRejected) {
    throw environmentError("TEST_ENVIRONMENT_NOT_ALLOWED", "当前运行环境不在测试初始化器允许列表中");
  }
  return assertTestEnvironment("");
}

function diagnoseEnvironment(diagnostic) {
  assertResolvedEnvironment(diagnostic);
  return {
    resolvedEnvId: diagnostic.resolvedEnvId,
    isAllowedTestEnvironment: true,
    source: diagnostic.source,
    functionName: diagnostic.functionName
  };
}

function logEnvironmentDiagnostic(diagnostic) {
  const environment = diagnostic.resolvedEnvId === TEST_ENV_ID
    ? "TEST"
    : diagnostic.resolvedEnvId === PRODUCTION_ENV_ID ? "PRODUCTION" : "UNRESOLVED";
  const entry = diagnostic.resolvedEnvId
    ? { source: diagnostic.source, environment, functionName: diagnostic.functionName }
    : { source: diagnostic.source, candidateRejected: diagnostic.candidateRejected, functionName: diagnostic.functionName };
  console.log("[init-test-environment-env]", entry);
}

module.exports = {
  ALLOWED_ENVIRONMENTS,
  assertResolvedEnvironment,
  diagnoseEnvironment,
  logEnvironmentDiagnostic,
  resolveRuntimeEnvironment
};
