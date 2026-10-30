export {
  PRODUCTION_CLOUDBASE_ENV_ID,
  TEST_ENV_ERROR,
  assertAdminProductionConfig,
  resolveAdminEnvironment
} from "./environment-policy.js";
import { assertAdminProductionConfig, resolveAdminEnvironment } from "./environment-policy.js";

const runtimeConfig = {
  mode: import.meta.env.MODE,
  appEnv: import.meta.env.VITE_APP_ENV,
  configuredEnvId: import.meta.env.VITE_CLOUDBASE_ENV_ID,
  publishableKey: import.meta.env.VITE_CLOUDBASE_PUBLISHABLE_KEY
};

assertAdminProductionConfig(runtimeConfig);

export const adminEnvironment = resolveAdminEnvironment(runtimeConfig);
export const adminPublishableKey = String(runtimeConfig.publishableKey || "").trim();
