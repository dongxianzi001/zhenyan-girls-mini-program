import { cloudApp } from "../cloudbase/app";
import { adminEnvironment } from "../config/environment";
import { createCloudFunctionError, reportCloudFunctionError } from "./cloud-error-policy";

export async function callCloudFunction(name, data) {
  if (!cloudApp || !adminEnvironment.valid) {
    const error = new Error(adminEnvironment.errorCode || "CLOUDBASE_ENVIRONMENT_NOT_READY");
    error.code = adminEnvironment.errorCode || "CLOUDBASE_ENVIRONMENT_NOT_READY";
    throw error;
  }
  const response = await cloudApp.callFunction({ name, data, parse: true });
  const result = response && response.result;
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
