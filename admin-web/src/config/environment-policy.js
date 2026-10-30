export const PRODUCTION_CLOUDBASE_ENV_ID = "cloud1-d0gg4j781065160fc";
export const TEST_ENV_ERROR = "TEST_CLOUDBASE_ENV_ID_NOT_CONFIGURED";
export const PRODUCTION_APP_ENV_ERROR = "ADMIN_PRODUCTION_APP_ENV_INVALID";
export const PRODUCTION_ENV_ID_ERROR = "ADMIN_PRODUCTION_ENV_ID_MISMATCH";
export const PRODUCTION_KEY_ERROR = "ADMIN_PRODUCTION_PUBLISHABLE_KEY_NOT_CONFIGURED";
export const DEVELOPMENT_PRODUCTION_ENV_ERROR = "ADMIN_DEVELOPMENT_PRODUCTION_ENV_FORBIDDEN";

function clean(value) {
  return String(value || "").trim();
}

function configurationError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

export function assertAdminProductionConfig({ mode, appEnv, configuredEnvId, publishableKey }) {
  if (clean(mode) !== "production") {
    if (clean(appEnv) === "production" || clean(configuredEnvId) === PRODUCTION_CLOUDBASE_ENV_ID) {
      throw configurationError(DEVELOPMENT_PRODUCTION_ENV_ERROR);
    }
    return true;
  }
  if (clean(appEnv) !== "production") throw configurationError(PRODUCTION_APP_ENV_ERROR);
  if (clean(configuredEnvId) !== PRODUCTION_CLOUDBASE_ENV_ID) throw configurationError(PRODUCTION_ENV_ID_ERROR);
  if (!clean(publishableKey)) throw configurationError(PRODUCTION_KEY_ERROR);
  return true;
}

export function resolveAdminEnvironment({ appEnv, configuredEnvId }) {
  const target = clean(appEnv);
  const configured = clean(configuredEnvId);
  if (target === "production") {
    return {
      valid: true,
      envId: PRODUCTION_CLOUDBASE_ENV_ID,
      environmentName: "production",
      label: "生产环境",
      errorCode: ""
    };
  }
  if (target === "test") {
    if (!configured || configured === PRODUCTION_CLOUDBASE_ENV_ID) {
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
  DEVELOPMENT_PRODUCTION_ENV_ERROR,
  assertAdminProductionConfig,
  resolveAdminEnvironment
};
