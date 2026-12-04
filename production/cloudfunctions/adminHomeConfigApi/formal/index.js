const { isTestRuntime } = require("./_shared/test-runtime");
const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");
const { normalizeHomeConfig } = require("./_shared/home-config");
const { formalCloudFile } = require("./_shared/v3-formal-order-runtime");
const { COLLECTION, CONFIG_ID, isFormalHomeRuntime, isMissingHomeCollection, readFormalHomeConfig, readFormalHomeRecord } = require("./_shared/v3-formal-home-config");
const { runTransactionWithRetry } = require("./_shared/transaction-retry");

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

async function ensureFeaturedPackagesArePackages(entries, formal = false) {
  const ids = entries.map((item) => item.productId);
  if (!ids.length) return;
  if (formal && ids.length > 20) throw createBusinessError("INVALID_FEATURED_PACKAGE", "首页最多可选择 20 个推荐套餐");
  const scope = formal ? { economicDomain: "V3", fundDomain: "FORMAL", isTestData: false, enabled: true } : {};
  const result = await db.collection("products").where({ _id: db.command.in(ids), ...scope }).get();
  if (result.data.length !== ids.length || result.data.some((item) => String(item.productType || "").toUpperCase() !== "PACKAGE")) {
    throw createBusinessError("INVALID_FEATURED_PACKAGE", "推荐方案必须选择存在的套餐商品");
  }
}

async function updateFormalHomeConfig(params, context) {
  await assertAdmin(context);
  if (!params.config || typeof params.config !== "object" || !Number.isSafeInteger(params.expectedRevision) || params.expectedRevision < 0) {
    throw createBusinessError("INVALID_REQUEST", "首页配置参数无效");
  }
  const config = normalizeHomeConfig(params.config);
  const fileIds = [config.hero.image, ...[...config.quickEntries, ...config.brandServices].map((item) => item.icon)];
  if (fileIds.some((id) => id && !formalCloudFile(id))) {
    throw createBusinessError("INVALID_IMAGE_ENVIRONMENT", "请选择正式环境上传的图片");
  }
  await ensureFeaturedPackagesArePackages(config.featuredPackages, true);
  const revision = params.expectedRevision + 1;
  if (!Number.isSafeInteger(revision)) throw createBusinessError("INVALID_REQUEST", "首页配置版本无效");
  await runTransactionWithRetry(db, async (tx) => {
    const current = await readFormalHomeRecord(tx);
    if ((current?.revision || 0) !== params.expectedRevision) {
      throw createBusinessError("HOME_CONFIG_CHANGED", "首页配置已被更新，请重新加载后再保存");
    }
    const data = { revision, config, updatedAt: db.serverDate() };
    if (current) {
      const updated = await tx.collection(COLLECTION).doc(CONFIG_ID).update({ data });
      if (updated?.stats && updated.stats.updated !== 1) throw createBusinessError("HOME_CONFIG_CHANGED", "首页配置已被更新，请重新加载后再保存");
    } else {
      await tx.collection(COLLECTION).add({ data: { ...data, _id: CONFIG_ID, domain: "V3", fundDomain: "FORMAL", isTestData: false, createdAt: db.serverDate() } });
    }
  }, { step: "v3-formal-home-config-save" });
  return { ...config, formalHome: true, revision };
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

async function uploadHomeHero(params, context, formal = false) {
  const identity = await assertAdmin(context);
  const image = decodeHeroImage(params);
  if (formal) {
    const signature = image.extension === "png" ? "89504e470d0a1a0a" : "ffd8ff";
    if (!image.fileContent.toString("hex", 0, signature.length / 2).startsWith(signature)) {
      throw createBusinessError("INVALID_IMAGE", "图片内容与 JPG 或 PNG 格式不符");
    }
  }
  const directory = formal ? "v3-formal-home-config" : "home-config";
  const cloudPath = `${directory}/${Date.now()}_${Math.random().toString(36).slice(2, 10)}.${image.extension}`;
  const uploaded = await cloud.uploadFile({ cloudPath, fileContent: image.fileContent });
  if (formal && !formalCloudFile(uploaded?.fileID)) throw createBusinessError("INVALID_IMAGE_ENVIRONMENT", "图片存储环境校验失败");
  console.log("[admin-home-config]", JSON.stringify({ action: "uploadHomeHero", operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return { fileID: uploaded.fileID };
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = process.env.V3_FORMAL_ADMIN_RELEASE === "enabled" && isFormalHomeRuntime(process.env, context);
  if (!test && !formal) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用首页维护服务");
  try {
    const params = getParams(event);
    let data;
    if (params.action === "getHomeConfig" && formal) {
      await assertAdmin(context);
      const { config, revision } = await readFormalHomeConfig(db);
      data = { ...config, formalHome: true, revision };
    } else if (params.action === "getHomeConfig") data = await getHomeConfig(context);
    else if (params.action === "updateHomeConfig") data = formal ? await updateFormalHomeConfig(params, context) : await updateHomeConfig(params, context);
    else if (params.action === "uploadHomeHero") data = await uploadHomeHero(params, context, formal);
    else return failure("INVALID_ACTION", "不支持的请求类型");
    return success(data);
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    if (formal) {
      if (isMissingHomeCollection(error)) return failure("HOME_CONFIG_COLLECTION_MISSING", "正式首页配置集合尚未创建");
      if (/duplicate|E11000/i.test(errorMessage(error))) return failure("HOME_CONFIG_CHANGED", "首页配置已被更新，请重新加载后再保存");
      return failure("HOME_CONFIG_OPERATION_FAILED", "正式首页配置暂时不可用，请稍后重试");
    }
    const message = errorMessage(error);
    console.error("[admin-home-config] operation failed", JSON.stringify({ action: event && event.action || "unknown", code: error && error.code || "", message, timestamp: new Date().toISOString() }));
    return failure("HOME_CONFIG_OPERATION_FAILED", message);
  }
};
