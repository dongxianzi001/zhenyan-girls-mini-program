import { callCloudFunction } from "./cloud";

export function getSettings() {
  return callCloudFunction("adminSettingsApi", { action: "getSettings" });
}

export function saveOperationalSettings(settings, expected) {
  return callCloudFunction("adminSettingsApi", { action: "updateV3OperationalSettings", settings, expected });
}

export const getV3OperationsSettings = () => callCloudFunction("adminProductApi", { action: "getV3OperationsSettings" });
export const saveV3OperationsSettings = (changes, expected) =>
  callCloudFunction("adminProductApi", { action: "saveV3OperationsSettings", changes, expected });
export const listV3SettingsAudit = (page) => callCloudFunction("adminProductApi", { action: "listV3SettingsAudit", page });
