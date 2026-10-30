import cloudbase from "@cloudbase/js-sdk";
import { adminEnvironment, adminPublishableKey } from "../config/environment";

export const cloudApp = adminEnvironment.valid ? cloudbase.init({
  env: adminEnvironment.envId,
  accessKey: adminPublishableKey || undefined
}) : null;
