import { callCloudFunction } from "./cloud";

export async function getHomeConfig() {
  return callCloudFunction("adminHomeConfigApi", { action: "getHomeConfig" });
}

export async function saveHomeConfig(config, expectedRevision) {
  return callCloudFunction("adminHomeConfigApi", { action: "updateHomeConfig", config, expectedRevision });
}

export async function uploadHomeHero(fileBase64, mimeType) {
  return callCloudFunction("adminHomeConfigApi", { action: "uploadHomeHero", fileBase64, mimeType });
}
