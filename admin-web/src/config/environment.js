export {
  PRODUCTION_CLOUDBASE_ENV_ID,
  TEST_ENV_ERROR,
  assertAdminProductionConfig,
  resolveAdminEnvironment
} from "./environment-policy.js";
import { assertAdminProductionConfig, resolveAdminEnvironment } from "./environment-policy.js";

const runtimeConfig = {
  mode: import.meta.env.MODE,
  isBuild: import.meta.env.PROD,
  appEnv: import.meta.env.VITE_APP_ENV,
  configuredEnvId: import.meta.env.VITE_CLOUDBASE_ENV_ID,
  publishableKey: import.meta.env.VITE_CLOUDBASE_PUBLISHABLE_KEY,
  formalRelease: import.meta.env.VITE_V3_FORMAL_ADMIN_RELEASE
};

assertAdminProductionConfig(runtimeConfig);

export const adminEnvironment = resolveAdminEnvironment(runtimeConfig);
export const adminPublishableKey = String(runtimeConfig.publishableKey || "").trim();
