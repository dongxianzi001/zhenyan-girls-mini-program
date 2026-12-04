export const PRODUCTION_CLOUDBASE_ENV_ID = "cloud1-d0gg4j781065160fc";
export const TEST_CLOUDBASE_ENV_ID = "zhenyan-test-d2grtc0azb3718b06";
export const TEST_ENV_ERROR = "TEST_CLOUDBASE_ENV_ID_NOT_CONFIGURED";
export const PRODUCTION_APP_ENV_ERROR = "ADMIN_PRODUCTION_APP_ENV_INVALID";
export const PRODUCTION_ENV_ID_ERROR = "ADMIN_PRODUCTION_ENV_ID_MISMATCH";
export const PRODUCTION_KEY_ERROR = "ADMIN_PRODUCTION_PUBLISHABLE_KEY_NOT_CONFIGURED";
export const PRODUCTION_RELEASE_ERROR = "ADMIN_PRODUCTION_RELEASE_NOT_ENABLED";
export const DEVELOPMENT_PRODUCTION_ENV_ERROR = "ADMIN_DEVELOPMENT_PRODUCTION_ENV_FORBIDDEN";

function clean(value) {
  return String(value || "").trim();
}

function configurationError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

export function assertAdminProductionConfig({ mode, isBuild, appEnv, configuredEnvId, publishableKey, formalRelease }) {
  const target = clean(appEnv);
  const envId = clean(configuredEnvId);
  if (target === "test" && envId === TEST_CLOUDBASE_ENV_ID) return true;
  if (mode !== "production" || isBuild !== true) throw configurationError(DEVELOPMENT_PRODUCTION_ENV_ERROR);
  if (target !== "production") throw configurationError(PRODUCTION_APP_ENV_ERROR);
  if (envId !== PRODUCTION_CLOUDBASE_ENV_ID) throw configurationError(PRODUCTION_ENV_ID_ERROR);
  if (formalRelease !== "enabled") throw configurationError(PRODUCTION_RELEASE_ERROR);
  if (!clean(publishableKey) || /^(?:your|replace|example|pk_\.{3})/i.test(clean(publishableKey))) {
    throw configurationError(PRODUCTION_KEY_ERROR);
  }
  return true;
}

export function resolveAdminEnvironment({ mode, isBuild, appEnv, configuredEnvId, publishableKey, formalRelease }) {
  const target = clean(appEnv);
  const configured = clean(configuredEnvId);
  if (target === "test") {
    if (configured !== TEST_CLOUDBASE_ENV_ID) {
      return {
        valid: false,
        envId: "",
        environmentName: "test",
        label: "测试环境未配置",
        errorCode: TEST_ENV_ERROR
      };
    }
    return {
      valid: true,
      envId: configured,
      environmentName: "test",
      label: "测试环境",
      errorCode: ""
    };
  }
  if (target === "production") {
    try {
      assertAdminProductionConfig({ mode, isBuild, appEnv, configuredEnvId, publishableKey, formalRelease });
      return { valid: true, envId: configured, environmentName: "production", label: "正式环境", errorCode: "" };
    } catch (error) {
      return { valid: false, envId: "", environmentName: "unknown", label: "正式环境未启用", errorCode: error.code };
    }
  }
  return {
    valid: false,
    envId: "",
    environmentName: "unknown",
    label: "环境配置无效",
    errorCode: "ADMIN_ENVIRONMENT_INVALID"
  };
}

export default {
  PRODUCTION_CLOUDBASE_ENV_ID,
  TEST_ENV_ERROR,
  PRODUCTION_APP_ENV_ERROR,
  PRODUCTION_ENV_ID_ERROR,
  PRODUCTION_KEY_ERROR,
  PRODUCTION_RELEASE_ERROR,
  DEVELOPMENT_PRODUCTION_ENV_ERROR,
  assertAdminProductionConfig,
  resolveAdminEnvironment
};
