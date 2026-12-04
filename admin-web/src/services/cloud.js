import { cloudApp } from "../cloudbase/app";
import { adminEnvironment } from "../config/environment";
import { createCloudFunctionError, reportCloudFunctionError } from "./cloud-error-policy";

export async function callCloudFunction(name, data) {
  if (!cloudApp || !adminEnvironment.valid) {
    const error = new Error(adminEnvironment.errorCode || "CLOUDBASE_ENVIRONMENT_NOT_READY");
    error.code = adminEnvironment.errorCode || "CLOUDBASE_ENVIRONMENT_NOT_READY";
    throw error;
  }
  const payload = adminEnvironment.environmentName === "production" ? { ...data, zhenyanClientVersion: 3 } : data;
  const response = await cloudApp.callFunction({ name, data: payload, parse: true });
  // The Web SDK returns business failures directly, while successful function
  // responses may be wrapped in `result`.
  const result = response && (response.result ?? response);
  if (!result || result.success !== true) {
    const error = createCloudFunctionError(name, data, result);
    reportCloudFunctionError(error, import.meta.env.DEV);
    if (error.code === "ADMIN_FORBIDDEN" && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("admin-forbidden"));
    }
    throw error;
  }
  return result.data;
}
