import { callCloudFunction } from "./cloud";

export function getSettings() {
  return callCloudFunction("adminSettingsApi", { action: "getSettings" });
}

export function saveOperationalSettings(settings) {
  return callCloudFunction("adminSettingsApi", { action: "updateOperationalSettings", settings });
}
