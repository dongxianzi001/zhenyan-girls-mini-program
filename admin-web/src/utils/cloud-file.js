import { cloudApp } from "../cloudbase/app";

const cache = new Map();
const CACHE_BUFFER = 60 * 1000;

export async function resolveCloudFileUrl(fileID) {
  const value = String(fileID || "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value) || value.startsWith("data:")) return value;
  const cached = cache.get(value);
  if (cached && cached.expiresAt > Date.now() + CACHE_BUFFER) return cached.url;
  const result = await cloudApp.getTempFileURL({ fileList: [{ fileID: value, maxAge: 600 }] });
  const item = result && result.fileList && result.fileList[0];
  const url = item && (item.tempFileURL || item.download_url);
  if (!url) throw new Error(item && item.message || "图片地址获取失败");
  cache.set(value, { url, expiresAt: Date.now() + 9 * 60 * 1000 });
  return url;
}

export async function resolveCloudFileUrls(fileIDs) {
  const values = [...new Set((fileIDs || []).map((value) => String(value || "").trim()).filter(Boolean))];
  return Promise.all(values.map(async (value) => [value, await resolveCloudFileUrl(value)]));
}
