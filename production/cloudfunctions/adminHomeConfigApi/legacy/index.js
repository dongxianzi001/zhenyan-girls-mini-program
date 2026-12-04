const { legacyWhere } = require("./legacy-commerce-scope");
const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");
const { normalizeHomeConfig } = require("./_shared/home-config");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const HOME_CONFIGS = "homeConfigs";

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }
function createBusinessError(code, message) { const error = new Error(message); error.isBusinessError = true; error.code = code; return error; }
function getParams(event) { return event.data && typeof event.data === "object" ? Object.assign({}, event, event.data) : event; }
const HERO_IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png" };
const MAX_HERO_IMAGE_SIZE = 5 * 1024 * 1024;

async function assertAdmin(context) {
  const result = await adminIdentity.isAdmin(db, context);
  if (!result.isAdmin) throw createBusinessError("ADMIN_FORBIDDEN", "当前账号没有管理权限");
  return result.identity;
}

function isMissingCollection(error) {
  const message = `${error && error.code || ""} ${error && error.message || ""}`;
  return /DATABASE_COLLECTION_NOT_EXIST|collection.*not.*exist|collection.*不存在/i.test(message);
}

function errorMessage(error) {
  return String(error && error.message || "首页配置服务暂时不可用").replace(/[\r\n]+/g, " ").slice(0, 300);
}

async function ensureHomeConfigCollection() {
  try {
    await db.collection(HOME_CONFIGS).limit(1).get();
  } catch (error) {
    if (!isMissingCollection(error)) throw error;
    if (typeof db.createCollection !== "function") {
      throw createBusinessError("HOME_CONFIG_COLLECTION_MISSING", "首页配置集合 homeConfigs 不存在，请在 CloudBase 数据库中创建后重试");
    }
    try {
      await db.createCollection(HOME_CONFIGS);
      console.log("[admin-home-config]", JSON.stringify({ action: "createCollection", collection: HOME_CONFIGS, timestamp: new Date().toISOString() }));
    } catch (createError) {
      if (!isMissingCollection(createError) && !/already.*exist|已存在/i.test(errorMessage(createError))) throw createError;
    }
  }
}

async function getHomeConfigDocument() {
  try {
    const result = await db.collection(HOME_CONFIGS).limit(1).get();
    return result.data && result.data[0];
  } catch (error) {
    if (isMissingCollection(error)) return null;
    throw error;
  }
}

async function ensureFeaturedPackagesArePackages(entries) {
  const ids = entries.map((item) => item.productId);
  if (!ids.length) return;
  const result = await db.collection("products").where(legacyWhere(db, { _id: db.command.in(ids) })).get();
  if (result.data.length !== ids.length || result.data.some((item) => String(item.productType || "").toUpperCase() !== "PACKAGE")) {
    throw createBusinessError("INVALID_FEATURED_PACKAGE", "推荐方案必须选择存在的套餐商品");
  }
}

async function getHomeConfig(context) {
  await assertAdmin(context);
  return normalizeHomeConfig(await getHomeConfigDocument());
}

async function updateHomeConfig(params, context) {
  const identity = await assertAdmin(context);
  if (!params.config || typeof params.config !== "object") throw createBusinessError("INVALID_REQUEST", "首页配置参数无效");
  const config = normalizeHomeConfig(params.config);
  await ensureHomeConfigCollection();
  await ensureFeaturedPackagesArePackages(config.featuredPackages);
  const existing = await getHomeConfigDocument();
  if (existing) {
    await db.collection(HOME_CONFIGS).doc(existing._id).update({ data: Object.assign({}, config, { updatedAt: db.serverDate() }) });
  } else {
    await db.collection(HOME_CONFIGS).add({ data: Object.assign({}, config, { createdAt: db.serverDate(), updatedAt: db.serverDate() }) });
  }
  console.log("[admin-home-config]", JSON.stringify({ action: "updateHomeConfig", operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return normalizeHomeConfig(await getHomeConfigDocument());
}

function decodeHeroImage(params) {
  const mimeType = String(params.mimeType || "").toLowerCase();
  if (!HERO_IMAGE_TYPES[mimeType]) throw createBusinessError("INVALID_IMAGE_TYPE", "请上传 JPG 或 PNG 格式的图片");
  if (typeof params.fileBase64 !== "string" || !params.fileBase64) throw createBusinessError("INVALID_IMAGE", "图片数据无效，请重新选择图片");
  const fileContent = Buffer.from(params.fileBase64, "base64");
  if (!fileContent.length) throw createBusinessError("INVALID_IMAGE", "图片数据无效，请重新选择图片");
  if (fileContent.length > MAX_HERO_IMAGE_SIZE) throw createBusinessError("IMAGE_TOO_LARGE", "图片大小不能超过 5MB");
  return { fileContent, extension: HERO_IMAGE_TYPES[mimeType] };
}

async function uploadHomeHero(params, context) {
  const identity = await assertAdmin(context);
  const image = decodeHeroImage(params);
  const cloudPath = `home-config/${Date.now()}_${Math.random().toString(36).slice(2, 10)}.${image.extension}`;
  const uploaded = await cloud.uploadFile({ cloudPath, fileContent: image.fileContent });
  console.log("[admin-home-config]", JSON.stringify({ action: "uploadHomeHero", operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return { fileID: uploaded.fileID };
}

exports.main = async (event = {}, context = {}) => {
  try {
    const params = getParams(event);
    let data;
    if (params.action === "getHomeConfig") data = await getHomeConfig(context);
    else if (params.action === "updateHomeConfig") data = await updateHomeConfig(params, context);
    else if (params.action === "uploadHomeHero") data = await uploadHomeHero(params, context);
    else return failure("INVALID_ACTION", "不支持的请求类型");
    return success(data);
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    const message = errorMessage(error);
    console.error("[admin-home-config] operation failed", JSON.stringify({ action: event && event.action || "unknown", code: error && error.code || "", message, timestamp: new Date().toISOString() }));
    return failure("HOME_CONFIG_OPERATION_FAILED", message);
  }
};
