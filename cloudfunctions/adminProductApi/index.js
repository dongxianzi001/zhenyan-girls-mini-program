const { isTestRuntime, TEST_ENV_ID } = require("./_shared/test-runtime");
const { inFormalEnvironment, isFormalOrderRuntime, formalCloudFile } = require("./_shared/v3-formal-order-runtime");
const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");
const { OFFICIAL_PACKAGES, PRODUCT_TYPE, SALE_MODE, normalizeProductType, normalizeSaleMode, singlePerformanceConfig } = require("./_shared/product-model");
const { runTransactionWithRetry, normalizeTransactionErrorCode } = require("./_shared/transaction-retry");
const { getV3StockThreshold, getV3OperationsSettings, saveV3OperationsSettings, listV3SettingsAudit } = require("./v3-operations-settings");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const command = db.command;
const PRODUCTS = "products";
const CATEGORIES = "categories";
const SETTINGS = "systemSettings";
const MAX_PRODUCT_PAGE_SIZE = 100;
const MAX_CATEGORY_PAGE_SIZE = 100;
const DEFAULT_LOW_STOCK_THRESHOLD = 5;
const SALES_STATUSES = ["PAID", "SHIPPED", "RECEIVED"];
const PRODUCT_IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
// A 4 MB file leaves room for Base64 and JSON in the synchronous invocation.
const MAX_PRODUCT_IMAGE_SIZE = 4 * 1024 * 1024;
const FORMAL_PRODUCT_SCOPE = { economicDomain: "V3", fundDomain: "FORMAL", isTestData: false };

function success(data) {
  return { success: true, data };
}

function failure(code, message) {
  return { success: false, code, message };
}

function createBusinessError(code, message) {
  const error = new Error(message);
  error.isBusinessError = true;
  error.code = code;
  return error;
}

function getParams(event) {
  return event.data && typeof event.data === "object"
    ? Object.assign({}, event, event.data)
    : event;
}

async function assertAdmin(context) {
  const result = await adminIdentity.isAdmin(db, context);
  if (!result.isAdmin) {
    throw createBusinessError("ADMIN_FORBIDDEN", "无管理权限");
  }
  return result.identity;
}

async function getLowStockThreshold() {
  const result = await db.collection(SETTINGS).where({ key: "lowStockThreshold" }).limit(1).get();
  const threshold = Number(result.data[0] && result.data[0].value);
  return Number.isInteger(threshold) && threshold >= 0 ? threshold : DEFAULT_LOW_STOCK_THRESHOLD;
}

function normalizePage(value, fallback) {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : fallback;
}

function normalizeInteger(value, fieldName, options) {
  const number = Number(value);
  const min = options && Number.isInteger(options.min) ? options.min : 0;
  const max = options && Number.isInteger(options.max) ? options.max : Number.MAX_SAFE_INTEGER;
  if (!Number.isInteger(number) || number < min || number > max) {
    throw createBusinessError("INVALID_" + fieldName.toUpperCase(), fieldName + "无效");
  }
  return number;
}

function normalizeBoolean(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function normalizeText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function normalizeImages(images) {
  if (!Array.isArray(images)) {
    return [];
  }
  return images
    .map((item) => normalizeText(item, 1000))
    .filter(Boolean)
    .slice(0, 9);
}

function decodeProductImage(params) {
  const mimeType = String(params.mimeType || "").toLowerCase();
  if (!PRODUCT_IMAGE_TYPES[mimeType]) throw createBusinessError("INVALID_IMAGE_TYPE", "请上传 JPG、PNG 或 WEBP 格式的图片");
  if (typeof params.fileBase64 !== "string" || !params.fileBase64) throw createBusinessError("INVALID_IMAGE", "图片数据无效，请重新选择图片");
  const fileContent = Buffer.from(params.fileBase64, "base64");
  if (!fileContent.length) throw createBusinessError("INVALID_IMAGE", "图片数据无效，请重新选择图片");
  if (fileContent.length > MAX_PRODUCT_IMAGE_SIZE) throw createBusinessError("IMAGE_TOO_LARGE", "图片大小不能超过 4 MB");
  return { fileContent, extension: PRODUCT_IMAGE_TYPES[mimeType] };
}

function normalizeTags(tags) {
  if (!Array.isArray(tags)) {
    return [];
  }
  return tags
    .map((item) => normalizeText(item, 20))
    .filter(Boolean)
    .filter((item, index, list) => list.indexOf(item) === index)
    .slice(0, 10);
}

function normalizePackageItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50) {
    throw createBusinessError("INVALID_PACKAGE_ITEMS", "请填写套餐组成");
  }
  return items.map((item) => {
    const name = normalizeText(item && item.name, 50);
    const quantity = Number(item && item.quantity);
    if (!name || !Number.isInteger(quantity) || quantity < 1) {
      throw createBusinessError("INVALID_PACKAGE_ITEMS", "套餐组成名称和数量无效");
    }
    return { name, quantity };
  });
}

function normalizeRewardConfig(value, productType, priceFen) {
  const config = value && typeof value === "object" ? value : {};
  const packageDefault = productType === PRODUCT_TYPE.PACKAGE;
  if (!packageDefault) {
    return {
      directEligible: false,
      rewardBaseFen: 0,
      cityEligible: false,
      cityRegionRewardFen: 0,
      cityUmbrellaRewardFen: 0,
      provinceEligible: false,
      provinceRegionRewardFen: 0,
      provinceUmbrellaRewardFen: 0
    };
  }
  const directEligible = normalizeBoolean(config.directEligible,
    config.directCycleEligible === undefined ? packageDefault : config.directCycleEligible === true);
  const cityEligible = normalizeBoolean(config.cityEligible,
    config.cityRegionRewardFen === undefined ? packageDefault : Number(config.cityRegionRewardFen) > 0);
  const provinceEligible = normalizeBoolean(config.provinceEligible,
    config.provinceRegionRewardFen === undefined ? packageDefault : Number(config.provinceRegionRewardFen) > 0);
  const cityUmbrellaRewardFen = normalizeInteger(config.cityUmbrellaRewardFen !== undefined ? config.cityUmbrellaRewardFen : (config.cityRegionRewardFen || 0), "cityUmbrellaRewardFen");
  const provinceUmbrellaRewardFen = normalizeInteger(config.provinceUmbrellaRewardFen !== undefined ? config.provinceUmbrellaRewardFen : (config.provinceRegionRewardFen || 0), "provinceUmbrellaRewardFen");
  return {
    directEligible,
    rewardBaseFen: normalizeInteger(config.rewardBaseFen === undefined ? (directEligible ? priceFen : 0) : config.rewardBaseFen, "rewardBaseFen"),
    cityEligible,
    cityRegionRewardFen: cityUmbrellaRewardFen,
    cityUmbrellaRewardFen,
    provinceEligible,
    provinceRegionRewardFen: provinceUmbrellaRewardFen,
    provinceUmbrellaRewardFen
  };
}

function normalizePerformanceConfig(value, productType, legacyRewardConfig, packageCode) {
  const config = value && typeof value === "object" ? value : {};
  const legacy = legacyRewardConfig && typeof legacyRewardConfig === "object" ? legacyRewardConfig : {};
  const defaults = singlePerformanceConfig();
  const legacyPackageEligible = productType === PRODUCT_TYPE.PACKAGE && legacy.performanceEligible !== undefined
    ? legacy.performanceEligible !== false
    : defaults.teamPerformanceEligible;
  const teamPerformanceEligible = normalizeBoolean(config.teamPerformanceEligible, legacyPackageEligible);
  return {
    teamPerformanceEligible,
    directRecruitEligible: productType === PRODUCT_TYPE.PACKAGE && packageCode !== "MASK"
      && (["PRINCIPAL", "PARTNER"].includes(packageCode) || config.directRecruitEligible === true),
    agentUpgradeEligible: normalizeBoolean(config.agentUpgradeEligible, teamPerformanceEligible)
  };
}

function normalizeMinPurchaseQuantity(value, fallback) {
  const source = value === undefined ? fallback : value;
  return normalizeInteger(source === undefined ? 1 : source, "minPurchaseQuantity", { min: 1, max: 100000 });
}

function normalizeGroupSale(source, fallback) {
  const product = source && typeof source === "object" ? source : {};
  const existing = fallback && typeof fallback === "object" ? fallback : {};
  const packageUnit = normalizeText(product.packageUnit !== undefined ? product.packageUnit : existing.packageUnit || "组", 10) || "组";
  const packageQuantity = normalizeInteger(product.packageQuantity !== undefined ? product.packageQuantity : existing.packageQuantity || 1, "packageQuantity", { min: 1, max: 100000 });
  const packagePriceFen = normalizeInteger(product.packagePriceFen !== undefined ? product.packagePriceFen : (existing.packagePriceFen !== undefined ? existing.packagePriceFen : (product.priceFen !== undefined ? product.priceFen : existing.priceFen)), "packagePriceFen");
  const minPackageBuy = normalizeInteger(product.minPackageBuy !== undefined ? product.minPackageBuy : existing.minPackageBuy || 1, "minPackageBuy", { min: 1, max: 100000 });
  const maxSource = product.maxPackageBuy !== undefined ? product.maxPackageBuy : existing.maxPackageBuy || 0;
  const maxPackageBuy = normalizeInteger(maxSource, "maxPackageBuy", { min: 0, max: 100000 });
  if (maxPackageBuy && maxPackageBuy < minPackageBuy) throw createBusinessError("INVALID_MAXPACKAGEBUY", "最大购买组数不能小于最低购买组数");
  return { packageUnit, packageQuantity, packagePriceFen, minPackageBuy, maxPackageBuy };
}

function normalizeProduct(source, fallback) {
  const product = source && typeof source === "object" ? source : {};
  const existing = fallback || {};
  const name = normalizeText(product.name !== undefined ? product.name : existing.name, 100);
  const categoryId = normalizeText(product.categoryId !== undefined ? product.categoryId : existing.categoryId, 100);
  if (!name) {
    throw createBusinessError("INVALID_PRODUCT_NAME", "请输入商品名称");
  }
  const requestedType = normalizeProductType(product.productType !== undefined ? product.productType : existing.productType);
  const saleMode = normalizeSaleMode(product.saleMode !== undefined ? product.saleMode : existing.saleMode, requestedType);
  const productType = saleMode === SALE_MODE.PLAN ? PRODUCT_TYPE.PACKAGE : PRODUCT_TYPE.SINGLE;
  if (productType === PRODUCT_TYPE.SINGLE && !categoryId) throw createBusinessError("INVALID_CATEGORY_ID", "请选择商品分类");
  const groupSale = saleMode === SALE_MODE.PACKAGE ? normalizeGroupSale(product, existing) : null;
  const priceFen = groupSale ? groupSale.packagePriceFen : normalizeInteger(product.priceFen !== undefined ? product.priceFen : existing.priceFen, "priceFen");
  const packageItems = productType === PRODUCT_TYPE.PACKAGE
    ? normalizePackageItems(product.packageItems !== undefined ? product.packageItems : existing.packageItems)
    : [];
  const packageCode = productType === PRODUCT_TYPE.PACKAGE
    ? normalizeText(product.packageCode !== undefined ? product.packageCode : existing.packageCode, 40).toUpperCase()
    : "";
  if (productType === PRODUCT_TYPE.PACKAGE && (!packageCode || !/^[A-Z0-9_-]+$/.test(packageCode))) {
    throw createBusinessError("INVALID_PACKAGE_CODE", "套餐编码仅支持大写英文、数字、下划线和短横线");
  }
  const totalBoxes = productType === PRODUCT_TYPE.PACKAGE
    ? packageItems.reduce((total, item) => total + item.quantity, 0)
    : 0;

  return {
    name,
    subtitle: normalizeText(product.subtitle !== undefined ? product.subtitle : existing.subtitle, 120),
    categoryId,
    coverImage: normalizeText(product.coverImage !== undefined ? product.coverImage : existing.coverImage, 1000),
    mainImage: normalizeText(product.mainImage !== undefined ? product.mainImage : existing.mainImage, 1000),
    images: normalizeImages(product.detailImages !== undefined ? product.detailImages : (product.images !== undefined ? product.images : (existing.detailImages || existing.images))),
    detailImages: normalizeImages(product.detailImages !== undefined ? product.detailImages : (product.images !== undefined ? product.images : (existing.detailImages || existing.images))),
    priceFen,
    originalPriceFen: normalizeInteger(product.originalPriceFen !== undefined ? product.originalPriceFen : existing.originalPriceFen || 0, "originalPriceFen"),
    stock: normalizeInteger(product.stock !== undefined ? product.stock : existing.stock, "stock"),
    enabled: normalizeBoolean(product.enabled, existing.enabled !== false),
    recommended: normalizeBoolean(product.recommended, existing.recommended === true),
    sort: normalizeInteger(product.sort !== undefined ? product.sort : existing.sort || 0, "sort", { min: -100000, max: 100000 }),
    description: normalizeText(product.description !== undefined ? product.description : existing.description, 5000),
    tags: normalizeTags(product.tags !== undefined ? product.tags : existing.tags),
    productType,
    saleMode,
    minPurchaseQuantity: normalizeMinPurchaseQuantity(product.minPurchaseQuantity, existing.minPurchaseQuantity),
    packageUnit: groupSale ? groupSale.packageUnit : "",
    packageQuantity: groupSale ? groupSale.packageQuantity : 0,
    packagePriceFen: groupSale ? groupSale.packagePriceFen : 0,
    minPackageBuy: groupSale ? groupSale.minPackageBuy : 1,
    maxPackageBuy: groupSale ? groupSale.maxPackageBuy : 0,
    packageCode,
    packageItems,
    totalBoxes,
    rewardConfig: normalizeRewardConfig(product.rewardConfig !== undefined ? product.rewardConfig : existing.rewardConfig, productType, priceFen),
    performanceConfig: normalizePerformanceConfig(product.performanceConfig !== undefined ? product.performanceConfig : existing.performanceConfig, productType, existing.rewardConfig, packageCode)
  };
}

function normalizeCategory(source, fallback) {
  const category = source && typeof source === "object" ? source : {};
  const existing = fallback || {};
  const name = normalizeText(category.name !== undefined ? category.name : existing.name, 50);
  const code = normalizeText(category.code !== undefined ? category.code : existing.code, 50).toLowerCase();
  if (!name) {
    throw createBusinessError("INVALID_CATEGORY_NAME", "请输入分类名称");
  }
  if (!code || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(code)) {
    throw createBusinessError("INVALID_CATEGORY_CODE", "分类编码仅支持英文、数字和短横线");
  }
  return {
    name,
    code,
    icon: normalizeText(category.icon !== undefined ? category.icon : existing.icon, 1000),
    image: normalizeText(category.image !== undefined ? category.image : existing.image, 1000),
    sort: normalizeInteger(category.sort !== undefined ? category.sort : existing.sort || 0, "sort", { min: -100000, max: 100000 }),
    enabled: normalizeBoolean(category.enabled, existing.enabled !== false)
  };
}

async function getProductById(productId, source = db) {
  const result = await source.collection(PRODUCTS).where({ _id: productId }).limit(1).get();
  const product = result.data[0];
  if (!product) {
    throw createBusinessError("PRODUCT_NOT_FOUND", "商品不存在");
  }
  return product;
}

function assertV3Product(product) {
  if (!product || product.economicDomain !== "V3") {
    throw createBusinessError("HISTORICAL_PRODUCT_READ_ONLY", "历史商品仅供查询，不能修改或删除");
  }
}

async function getCategoryById(categoryId) {
  const result = await db.collection(CATEGORIES).where({ _id: categoryId }).limit(1).get();
  const category = result.data[0];
  if (!category) {
    throw createBusinessError("CATEGORY_NOT_FOUND", "商品分类不存在");
  }
  return category;
}

async function ensureCategoryCodeAvailable(code, categoryId) {
  const result = await db.collection(CATEGORIES).where({ code }).limit(1).get();
  if (result.data.length && result.data[0]._id !== categoryId) {
    throw createBusinessError("CATEGORY_CODE_EXISTS", "分类编码已存在");
  }
}

async function ensurePackageCodeAvailable(code, productId, source = db) {
  if (!code) return;
  const result = await source.collection(PRODUCTS).where({ packageCode: code, economicDomain: "V3" }).limit(2).get();
  if (result.data.some((item) => item._id !== productId)) {
    throw createBusinessError("PACKAGE_CODE_EXISTS", "套餐编码已存在");
  }
}

// All V3 package-code writers touch the same document in their transaction.
// This serializes the check with creation, rename, and official seeding.
async function withProductCodeLock(callback, formal = false) {
  const result = await runTransactionWithRetry(db, async (tx) => {
    const lock = await tx.collection("v3ProductCodeControl").where({ _id: "V3_PRODUCT_CODE_LOCK" }).limit(1).get();
    const control = lock.data[0];
    if (!control || control.domain !== "V3"
      || (formal && (control.fundDomain !== "FORMAL" || control.isTestData !== false))) {
      throw createBusinessError("PRODUCT_CODE_CONTROL_NOT_READY", "套餐编码控制尚未就绪");
    }
    const updated = await tx.collection("v3ProductCodeControl").doc("V3_PRODUCT_CODE_LOCK").update({ data: { revision: command.inc(1) } });
    if (formal && updated?.stats?.updated !== 1) {
      throw createBusinessError("PRODUCT_CODE_CONTROL_NOT_READY", "套餐编码控制尚未就绪");
    }
    return callback(tx);
  }, { step: "v3-product-code" });
  return result && result.result !== undefined ? result.result : result;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildProductQuery(params, lowStockThreshold, formal) {
  const baseQuery = formal ? { ...FORMAL_PRODUCT_SCOPE } : {};
  const keyword = normalizeText(params.keyword, 100);
  const categoryId = normalizeText(params.categoryId, 100);
  if (categoryId) {
    baseQuery.categoryId = categoryId;
  }
  const productType = normalizeText(params.productType, 20).toUpperCase();
  if (productType === PRODUCT_TYPE.PACKAGE) baseQuery.productType = PRODUCT_TYPE.PACKAGE;
  if (productType === PRODUCT_TYPE.SINGLE) baseQuery.productType = command.neq(PRODUCT_TYPE.PACKAGE);
  if (typeof params.enabled === "boolean") {
    baseQuery.enabled = params.enabled;
  }
  if (params.stockWarning === true || params.stockWarning === "1" || params.stockWarning === "true") {
    baseQuery.stock = command.lte(lowStockThreshold);
  }
  if (!keyword) {
    return baseQuery;
  }
  const expression = new db.RegExp({
    regexp: escapeRegExp(keyword),
    options: "i"
  });
  return command.or(
    Object.assign({}, baseQuery, { name: expression }),
    Object.assign({}, baseQuery, { subtitle: expression })
  );
}

async function enrichSales(products, formal) {
  async function countSales(items, v3) {
    const ids = items.map((item) => item._id).filter(Boolean);
    if (!ids.length) return {};
    const match = { status: command.in(SALES_STATUSES) };
    if (v3) match.economicDomain = "V3";
    if (formal) Object.assign(match, FORMAL_PRODUCT_SCOPE);
    const result = await db.collection("orders").aggregate()
      .match(match)
      .unwind("$items")
      .match({ "items.productId": command.in(ids) })
      .group({ _id: { orderId: "$_id", productId: "$items.productId" }, quantityCount: command.aggregate.sum("$items.quantity") })
      .group({ _id: "$_id.productId", quantityCount: command.aggregate.sum("$quantityCount"), orderCount: command.aggregate.sum(1) })
      .end();
    return (result.list || []).reduce((map, item) => { map[item._id] = { quantityCount: Number(item.quantityCount) || 0, orderCount: Number(item.orderCount) || 0 }; return map; }, {});
  }
  const [v3Counts, historicalCounts] = await Promise.all([
    countSales(products.filter((item) => item.economicDomain === "V3"), true),
    countSales(products.filter((item) => item.economicDomain !== "V3"), false)
  ]);
  return products.map((item) => Object.assign({}, item, {
    productType: normalizeProductType(item.productType),
    salesCount: normalizeProductType(item.productType) === PRODUCT_TYPE.PACKAGE
      ? (((item.economicDomain === "V3" ? v3Counts : historicalCounts)[item._id] || {}).orderCount || 0)
      : (((item.economicDomain === "V3" ? v3Counts : historicalCounts)[item._id] || {}).quantityCount || 0)
  }));
}

async function listProducts(params, context, formal, formalCatalog) {
  await assertAdmin(context);
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_PRODUCT_PAGE_SIZE);
  const lowStockThreshold = formal || params.economicDomain === "V3" ? await getV3StockThreshold(db, formal) : await getLowStockThreshold();
  const query = buildProductQuery(params, lowStockThreshold, formal);
  const collection = db.collection(PRODUCTS).where(query);
  const [countResult, listResult] = await Promise.all([
    collection.count(),
    collection.orderBy("sort", "desc").orderBy("createdAt", "desc")
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .get()
  ]);
  return {
    list: await enrichSales(listResult.data, formal),
    ...(formal ? { imagesOnly: true, formalCatalog } : {}),
    page,
    pageSize,
    total: countResult.total,
    hasMore: page * pageSize < countResult.total,
    lowStockThreshold
  };
}

function assertImageProductScope(product, formal) {
  assertV3Product(product);
  if (formal ? Object.entries(FORMAL_PRODUCT_SCOPE).some(([key, value]) => product[key] !== value)
    : product.fundDomain === "FORMAL" || product.isTestData === false) {
    throw createBusinessError("V3_PRODUCT_DOMAIN_MISMATCH", "当前环境不能维护该商品的图片");
  }
}

async function getProduct(params, context, formal) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId) {
    throw createBusinessError("INVALID_PRODUCT_ID", "商品参数无效");
  }
  const product = await getProductById(productId);
  if (formal) assertImageProductScope(product, true);
  const [view] = await enrichSales([product], formal);
  return { product: formal ? { ...view, imagesOnly: true } : view };
}

async function uploadProductImage(params, context) {
  const identity = await assertAdmin(context);
  const image = decodeProductImage(params);
  const cloudPath = `products/${Date.now()}_${Math.random().toString(36).slice(2, 10)}.${image.extension}`;
  const uploaded = await cloud.uploadFile({ cloudPath, fileContent: image.fileContent });
  console.log("[admin-product-image]", JSON.stringify({ action: "upload", operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return { fileID: uploaded.fileID };
}

function imageSnapshot(product) {
  return { coverImage: product.coverImage || "", mainImage: product.mainImage || "",
    detailImages: product.detailImages || product.images || [] };
}

function imageInput(value) {
  if (!value || typeof value.coverImage !== "string" || typeof value.mainImage !== "string"
    || !Array.isArray(value.detailImages) || value.detailImages.length > 9
    || ![value.coverImage, value.mainImage, ...value.detailImages].every((id) => typeof id === "string" && id.length <= 1000 && id === id.trim())
    || value.detailImages.some((id) => !id)) {
    throw createBusinessError("INVALID_PRODUCT_IMAGES", "图片资料有误，请重新加载后保存");
  }
  return { coverImage: value.coverImage, mainImage: value.mainImage, detailImages: value.detailImages };
}

async function updateProductImages(params, context, formal) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId) throw createBusinessError("INVALID_PRODUCT_ID", "商品参数无效");
  const images = imageInput(params.images);
  const expected = imageInput(params.expectedImages);
  const result = await runTransactionWithRetry(db, async (tx) => {
    const product = await getProductById(productId, tx);
    assertImageProductScope(product, formal);
    const current = imageSnapshot(product);
    if (JSON.stringify(images) === JSON.stringify(current)) return { productId, changed: false };
    if (JSON.stringify(expected) !== JSON.stringify(current)) {
      throw createBusinessError("PRODUCT_IMAGES_CHANGED", "商品图片已被修改，请重新加载后保存");
    }
    const prior = new Set([current.coverImage, current.mainImage, ...current.detailImages]);
    const requested = [images.coverImage, images.mainImage, ...images.detailImages].filter(Boolean);
    if (requested.some((id) => {
      if (prior.has(id)) return false;
      const path = id.slice(id.indexOf("/", "cloud://".length));
      const sameEnvironment = formal ? formalCloudFile(id) : id.startsWith(`cloud://${TEST_ENV_ID}.`);
      return !sameEnvironment || !/^\/products\/\d+_[a-z0-9]+\.(?:jpe?g|png|webp)$/i.test(path);
    })) {
      throw createBusinessError("INVALID_PRODUCT_IMAGE_FILE", "只能保存当前环境上传的商品图片");
    }
    const updated = await tx.collection(PRODUCTS).doc(productId).update({
      data: { ...images, images: images.detailImages, updatedAt: db.serverDate() }
    });
    if (updated?.stats?.updated !== 1) throw createBusinessError("PRODUCT_IMAGES_CHANGED", "商品图片保存失败，请重新加载");
    return { productId, changed: true };
  }, { step: "v3-product-images" });
  return result?.result ?? result;
}

async function createProduct(params, context) {
  await assertAdmin(context);
  const product = normalizeProduct(params.product);
  if (product.productType !== PRODUCT_TYPE.PACKAGE) throw createBusinessError("V3_PACKAGE_ONLY", "V3只能新增套餐商品");
  assertConfiguredPackageEligibility(product.packageCode, params.product, null);
  assertOfficialPackageEligibility(product);
  if (product.enabled) assertSalePrice(product);
  if (product.productType === PRODUCT_TYPE.SINGLE) await getCategoryById(product.categoryId);
  return withProductCodeLock(async (tx) => {
  await ensurePackageCodeAvailable(product.packageCode, undefined, tx);
  const result = await tx.collection(PRODUCTS).add({
    data: Object.assign({}, product, {
      economicDomain: "V3",
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    })
  });
  return { productId: result._id };
  });
}

function assertConfiguredPackageEligibility(packageCode, input, existing) {
  if (["PRINCIPAL", "PARTNER", "MASK"].includes(packageCode)) return;
  const proposed = input && typeof input === "object" ? input : {};
  const reward = proposed.rewardConfig !== undefined ? proposed.rewardConfig : existing && existing.rewardConfig;
  const performance = proposed.performanceConfig !== undefined ? proposed.performanceConfig : existing && existing.performanceConfig;
  if (!reward || typeof reward.directEligible !== "boolean" || !performance
    || ["teamPerformanceEligible", "agentUpgradeEligible", "directRecruitEligible"].some((key) => typeof performance[key] !== "boolean")) {
    throw createBusinessError("V3_PACKAGE_CONFIGURATION_NOT_READY", "请明确设置套餐的直属奖励、业绩和晋级资格");
  }
}

function assertOfficialPackageEligibility(product) {
  const official = OFFICIAL_PACKAGES.find((item) => item.packageCode === product.packageCode);
  if (!official) return;
  if (product.packageCode === "MASK" && (!Array.isArray(product.packageItems)
    || product.packageItems.length !== 1 || product.packageItems[0].quantity !== 10)) {
    throw createBusinessError("V3_PACKAGE_CONFIGURATION_NOT_READY", "面膜套餐每组须为10盒，请核对套餐组成");
  }
  if (product.priceFen !== official.priceFen || !product.rewardConfig || product.rewardConfig.directEligible !== true
    || !product.performanceConfig || product.performanceConfig.teamPerformanceEligible !== true
    || product.performanceConfig.agentUpgradeEligible !== true
    || product.performanceConfig.directRecruitEligible !== official.performanceConfig.directRecruitEligible) {
    throw createBusinessError("V3_PACKAGE_CONFIGURATION_NOT_READY", "固定套餐价格或奖励资格不符合V3规则，请核对后保存");
  }
}

function assertSalePrice(product) {
  if (!Number.isSafeInteger(product.priceFen) || product.priceFen <= 0) {
    throw createBusinessError("INVALID_SALE_PRICE", "上架套餐的售价必须大于零");
  }
}

async function updateProduct(params, context) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId) {
    throw createBusinessError("INVALID_PRODUCT_ID", "商品参数无效");
  }
  return withProductCodeLock(async (tx) => {
  const existing = await getProductById(productId, tx);
  assertV3Product(existing);
  const hasStockSnapshot = params.expectedStock !== undefined;
  if (hasStockSnapshot && (!Number.isSafeInteger(params.expectedStock) || params.expectedStock < 0 || existing.stock !== params.expectedStock)) {
    throw createBusinessError("PRODUCT_STOCK_CHANGED", "库存已变化，请重新打开商品后核对再保存");
  }
  if (params.expectedPackageItems !== undefined) {
    const expected = normalizePackageItems(params.expectedPackageItems);
    const current = normalizePackageItems(existing.packageItems);
    if (JSON.stringify(expected) !== JSON.stringify(current)) {
      throw createBusinessError("PRODUCT_PACKAGE_CHANGED", "套餐组成已变化，请重新打开商品后核对再保存");
    }
  }
  const product = normalizeProduct(params.product, existing);
  if (OFFICIAL_PACKAGES.some((item) => item.packageCode === existing.packageCode)
    && product.packageCode !== existing.packageCode) {
    throw createBusinessError("OFFICIAL_PACKAGE_CODE_LOCKED", "固定套餐编码不能修改，请新建其他套餐");
  }
  if (product.productType === PRODUCT_TYPE.PACKAGE) {
    assertConfiguredPackageEligibility(product.packageCode, params.product, existing);
    assertOfficialPackageEligibility(product);
    if (product.enabled) assertSalePrice(product);
  }
  if (!hasStockSnapshot && product.stock !== existing.stock) {
    throw createBusinessError("PRODUCT_STOCK_VERSION_REQUIRED", "请使用新版后台调整库存，或重新打开商品核对");
  }
  if (product.productType !== PRODUCT_TYPE.PACKAGE && product.enabled) throw createBusinessError("V3_PACKAGE_ONLY", "普通单品只能保留历史记录或下架");
  if (product.productType === PRODUCT_TYPE.SINGLE) await getCategoryById(product.categoryId);
  await ensurePackageCodeAvailable(product.packageCode, productId, tx);
  const filter = { _id: productId, economicDomain: "V3" };
  if (hasStockSnapshot) filter.stock = params.expectedStock;
  else delete product.stock;
  const updated = await tx.collection(PRODUCTS).where(filter).update({
    data: Object.assign({}, product, { updatedAt: db.serverDate() })
  });
  if (!updated.stats || updated.stats.updated !== 1) throw createBusinessError("PRODUCT_STOCK_CHANGED", "库存已变化，请重新打开商品后核对再保存");
  return { productId };
  });
}

async function ensureOfficialPackages(params, context, formal = false) {
  await assertAdmin(context);
  const initialStock = formal ? 0 : Number(params.initialStock);
  if (!Number.isInteger(initialStock) || initialStock < 0) {
    throw createBusinessError("INVALID_STOCK", "请输入套餐初始库存");
  }
  const results = [];
  for (const seed of OFFICIAL_PACKAGES) {
    const outcome = await withProductCodeLock(async (tx) => {
    const scope = formal ? FORMAL_PRODUCT_SCOPE : { economicDomain: "V3" };
    const existingResult = await tx.collection(PRODUCTS).where({ packageCode: seed.packageCode, ...scope }).limit(2).get();
    if (existingResult.data.length > 1) throw createBusinessError("PACKAGE_CODE_EXISTS", "套餐编码已存在重复记录");
    const existing = existingResult.data[0];
    if (existing) {
      return { productId: existing._id, packageCode: seed.packageCode, action: "unchanged" };
    } else {
      const product = normalizeProduct(Object.assign({ categoryId: "", coverImage: "", detailImages: [], description: "", tags: [], stock: initialStock }, seed));
      if (formal) {
        product.enabled = false;
        assertOfficialPackageEligibility(product);
      }
      const added = await tx.collection(PRODUCTS).add({
        data: { ...product, ...scope, createdAt: db.serverDate(), updatedAt: db.serverDate() }
      });
      return { productId: added._id, packageCode: seed.packageCode, action: "created" };
    }
    }, formal);
    results.push(outcome);
  }
  return { packages: results };
}

async function updateFormalPackageAvailability(params, context) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId || !Number.isSafeInteger(params.stock) || params.stock < 0
    || !Number.isSafeInteger(params.expectedStock) || params.expectedStock < 0
    || typeof params.enabled !== "boolean" || typeof params.expectedEnabled !== "boolean") {
    throw createBusinessError("INVALID_REQUEST", "请核对库存和商品状态");
  }
  return withProductCodeLock(async (tx) => {
    const product = await getProductById(productId, tx);
    assertImageProductScope(product, true);
    if (product.productType !== PRODUCT_TYPE.PACKAGE || !OFFICIAL_PACKAGES.some((seed) => seed.packageCode === product.packageCode)) {
      throw createBusinessError("V3_PACKAGE_ONLY", "仅支持已确认的三个固定套餐");
    }
    if (product.stock !== params.expectedStock || product.enabled !== params.expectedEnabled) {
      throw createBusinessError("PRODUCT_STOCK_CHANGED", "库存或上架状态已变化，请重新加载");
    }
    if (params.enabled) assertOfficialPackageEligibility(product);
    if (product.stock === params.stock && product.enabled === params.enabled) return { productId, changed: false };
    const updated = await tx.collection(PRODUCTS).where({
      _id: productId, ...FORMAL_PRODUCT_SCOPE, stock: params.expectedStock, enabled: params.expectedEnabled
    }).update({ data: { stock: params.stock, enabled: params.enabled, updatedAt: db.serverDate() } });
    if (updated?.stats?.updated !== 1) {
      throw createBusinessError("PRODUCT_STOCK_CHANGED", "库存或上架状态已变化，请重新加载");
    }
    return { productId, changed: true };
  }, true);
}

async function setProductEnabled(params, context) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId || typeof params.enabled !== "boolean") {
    throw createBusinessError("INVALID_REQUEST", "商品状态参数无效");
  }
  return withProductCodeLock(async (tx) => {
  const existing = await getProductById(productId, tx);
  assertV3Product(existing);
  if (params.enabled && normalizeProductType(existing.productType) !== PRODUCT_TYPE.PACKAGE) throw createBusinessError("V3_PACKAGE_ONLY", "普通单品已停止新销售，不能重新上架");
  if (params.enabled) {
    assertConfiguredPackageEligibility(existing.packageCode, existing, null);
    assertOfficialPackageEligibility(existing);
    assertSalePrice(existing);
  }
  await tx.collection(PRODUCTS).doc(productId).update({
    data: { enabled: params.enabled, updatedAt: db.serverDate() }
  });
  return { productId, enabled: params.enabled };
  });
}

async function setProductRecommended(params, context) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId || typeof params.recommended !== "boolean") {
    throw createBusinessError("INVALID_REQUEST", "商品推荐状态参数无效");
  }
  assertV3Product(await getProductById(productId));
  await db.collection(PRODUCTS).doc(productId).update({
    data: { recommended: params.recommended, updatedAt: db.serverDate() }
  });
  return { productId, recommended: params.recommended };
}

async function deleteProduct(params, context) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId) {
    throw createBusinessError("INVALID_PRODUCT_ID", "商品参数无效");
  }
  assertV3Product(await getProductById(productId));
  throw createBusinessError("PRODUCT_DELETE_DISABLED", "商品记录需要保留，请改为下架");
}

async function listCategories(params, context) {
  await assertAdmin(context);
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_CATEGORY_PAGE_SIZE);
  const collection = db.collection(CATEGORIES);
  const [countResult, listResult] = await Promise.all([
    collection.count(),
    collection.orderBy("sort", "desc").orderBy("createdAt", "asc")
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .get()
  ]);
  return {
    list: listResult.data,
    page,
    pageSize,
    total: countResult.total,
    hasMore: page * pageSize < countResult.total
  };
}

async function createCategory(params, context) {
  await assertAdmin(context);
  const category = normalizeCategory(params.category);
  await ensureCategoryCodeAvailable(category.code);
  const result = await db.collection(CATEGORIES).add({
    data: Object.assign({}, category, {
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    })
  });
  return { categoryId: result._id };
}

async function updateCategory(params, context) {
  await assertAdmin(context);
  const categoryId = normalizeText(params.categoryId, 100);
  if (!categoryId) {
    throw createBusinessError("INVALID_CATEGORY_ID", "分类参数无效");
  }
  const existing = await getCategoryById(categoryId);
  const category = normalizeCategory(params.category, existing);
  await ensureCategoryCodeAvailable(category.code, categoryId);
  await db.collection(CATEGORIES).doc(categoryId).update({
    data: Object.assign({}, category, { updatedAt: db.serverDate() })
  });
  return { categoryId };
}

async function setCategoryEnabled(params, context) {
  await assertAdmin(context);
  const categoryId = normalizeText(params.categoryId, 100);
  if (!categoryId || typeof params.enabled !== "boolean") {
    throw createBusinessError("INVALID_REQUEST", "分类状态参数无效");
  }
  await getCategoryById(categoryId);
  await db.collection(CATEGORIES).doc(categoryId).update({
    data: { enabled: params.enabled, updatedAt: db.serverDate() }
  });
  return { categoryId, enabled: params.enabled };
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = process.env.V3_FORMAL_PRODUCT_IMAGES === "enabled" && inFormalEnvironment(process.env, context);
  if (!test && !formal) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用商品维护");
  try {
    const params = getParams(event);
    const formalCatalog = formal && isFormalOrderRuntime(process.env, context);
    if (["getV3OperationsSettings", "saveV3OperationsSettings", "listV3SettingsAudit"].includes(params.action)) {
      const identity = await assertAdmin(context);
      if (params.action === "getV3OperationsSettings") return success(await getV3OperationsSettings(db, formal));
      if (params.action === "saveV3OperationsSettings") return success(await saveV3OperationsSettings(db, formal, params, identity));
      const page = normalizePage(params.page, 1);
      if (page > 1000) return failure("INVALID_REQUEST", "页码超出范围");
      return success(await listV3SettingsAudit(db, formal, page));
    }
    const formalCatalogAction = ["ensureOfficialPackages", "updateFormalPackageAvailability"].includes(params.action);
    if (formal && !(formalCatalog && formalCatalogAction)
      && !["listProducts", "getProduct", "listCategories", "uploadProductImage", "updateProductImages"].includes(params.action)) {
      return failure("PRODUCT_IMAGES_ONLY", "当前仅开放正式商品图片维护");
    }
    let data;
    switch (params.action) {
      case "listProducts": data = await listProducts(params, context, formal, formalCatalog); break;
      case "getProduct": data = await getProduct(params, context, formal); break;
      case "uploadProductImage": data = await uploadProductImage(params, context); break;
      case "updateProductImages": data = await updateProductImages(params, context, formal); break;
      case "createProduct": data = await createProduct(params, context); break;
      case "updateProduct": data = await updateProduct(params, context); break;
      case "setProductEnabled": data = await setProductEnabled(params, context); break;
      case "setProductRecommended": data = await setProductRecommended(params, context); break;
      case "deleteProduct": data = await deleteProduct(params, context); break;
      case "ensureOfficialPackages": data = await ensureOfficialPackages(params, context, formal); break;
      case "updateFormalPackageAvailability":
        if (!formalCatalog) return failure("INVALID_ACTION", "不支持的请求类型");
        data = await updateFormalPackageAvailability(params, context);
        break;
      case "listCategories": data = await listCategories(params, context); break;
      case "createCategory": data = await createCategory(params, context); break;
      case "updateCategory": data = await updateCategory(params, context); break;
      case "setCategoryEnabled": data = await setCategoryEnabled(params, context); break;
      default: return failure("INVALID_ACTION", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) {
      return failure(error.code, error.message);
    }
    const transactionCode = normalizeTransactionErrorCode(error);
    if (transactionCode) return failure(transactionCode, "商品操作繁忙，请稍后重试");
    console.error("adminProductApi failed", error);
    return failure("INTERNAL_ERROR", "商品管理服务暂不可用，请稍后重试");
  }
};
