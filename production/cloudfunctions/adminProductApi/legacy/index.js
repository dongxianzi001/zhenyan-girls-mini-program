const { legacyScope, legacyWhere } = require("./legacy-commerce-scope");
const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");
const { OFFICIAL_PACKAGES, PRODUCT_TYPE, SALE_MODE, normalizeProductType, normalizeSaleMode, singlePerformanceConfig } = require("./_shared/product-model");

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
const MAX_PRODUCT_IMAGE_SIZE = 5 * 1024 * 1024;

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
  if (fileContent.length > MAX_PRODUCT_IMAGE_SIZE) throw createBusinessError("IMAGE_TOO_LARGE", "图片大小不能超过 5MB");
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

function normalizePerformanceConfig(value, productType, legacyRewardConfig) {
  const config = value && typeof value === "object" ? value : {};
  const legacy = legacyRewardConfig && typeof legacyRewardConfig === "object" ? legacyRewardConfig : {};
  const defaults = singlePerformanceConfig();
  const legacyPackageEligible = productType === PRODUCT_TYPE.PACKAGE && legacy.performanceEligible !== undefined
    ? legacy.performanceEligible !== false
    : defaults.teamPerformanceEligible;
  const teamPerformanceEligible = normalizeBoolean(config.teamPerformanceEligible, legacyPackageEligible);
  return {
    teamPerformanceEligible,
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
    performanceConfig: normalizePerformanceConfig(product.performanceConfig !== undefined ? product.performanceConfig : existing.performanceConfig, productType, existing.rewardConfig)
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

async function getProductById(productId) {
  const result = await db.collection(PRODUCTS).where(legacyWhere(db, { _id: productId })).limit(1).get();
  const product = result.data[0];
  if (!product) {
    throw createBusinessError("PRODUCT_NOT_FOUND", "商品不存在");
  }
  return product;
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

async function ensurePackageCodeAvailable(code, productId) {
  if (!code) return;
  const result = await db.collection(PRODUCTS).where(legacyWhere(db, { packageCode: code })).limit(1).get();
  if (result.data.length && result.data[0]._id !== productId) {
    throw createBusinessError("PACKAGE_CODE_EXISTS", "套餐编码已存在");
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildProductQuery(params, lowStockThreshold) {
  const baseQuery = {};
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

async function enrichSales(products) {
  const ids = products.map((item) => item._id).filter(Boolean);
  if (!ids.length) return products;
  const result = await db.collection("orders").aggregate()
    .match(legacyScope(db)).match({ status: command.in(SALES_STATUSES) })
    .unwind("$items")
    .match({ "items.productId": command.in(ids) })
    .group({ _id: { orderId: "$_id", productId: "$items.productId" }, quantityCount: command.aggregate.sum("$items.quantity") })
    .group({ _id: "$_id.productId", quantityCount: command.aggregate.sum("$quantityCount"), orderCount: command.aggregate.sum(1) })
    .end();
  const counts = (result.list || []).reduce((map, item) => { map[item._id] = { quantityCount: Number(item.quantityCount) || 0, orderCount: Number(item.orderCount) || 0 }; return map; }, {});
  return products.map((item) => Object.assign({}, item, {
    productType: normalizeProductType(item.productType),
    salesCount: normalizeProductType(item.productType) === PRODUCT_TYPE.PACKAGE
      ? ((counts[item._id] && counts[item._id].orderCount) || 0)
      : ((counts[item._id] && counts[item._id].quantityCount) || 0)
  }));
}

async function listProducts(params, context) {
  await assertAdmin(context);
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_PRODUCT_PAGE_SIZE);
  const lowStockThreshold = await getLowStockThreshold();
  const query = buildProductQuery(params, lowStockThreshold);
  const collection = db.collection(PRODUCTS).where(legacyWhere(db, query));
  const [countResult, listResult] = await Promise.all([
    collection.count(),
    collection.orderBy("sort", "desc").orderBy("createdAt", "desc")
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .get()
  ]);
  return {
    list: await enrichSales(listResult.data),
    page,
    pageSize,
    total: countResult.total,
    hasMore: page * pageSize < countResult.total,
    lowStockThreshold
  };
}

async function getProduct(params, context) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId) {
    throw createBusinessError("INVALID_PRODUCT_ID", "商品参数无效");
  }
  const product = await getProductById(productId);
  return { product: (await enrichSales([product]))[0] };
}

async function uploadProductImage(params, context) {
  const identity = await assertAdmin(context);
  const image = decodeProductImage(params);
  const cloudPath = `products/${Date.now()}_${Math.random().toString(36).slice(2, 10)}.${image.extension}`;
  const uploaded = await cloud.uploadFile({ cloudPath, fileContent: image.fileContent });
  console.log("[admin-product-image]", JSON.stringify({ action: "upload", operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
  return { fileID: uploaded.fileID };
}

async function createProduct(params, context) {
  await assertAdmin(context);
  const product = normalizeProduct(params.product);
  if (product.productType === PRODUCT_TYPE.SINGLE) await getCategoryById(product.categoryId);
  await ensurePackageCodeAvailable(product.packageCode);
  const result = await db.collection(PRODUCTS).add({
    data: Object.assign({}, product, {
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    })
  });
  return { productId: result._id };
}

async function updateProduct(params, context) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId) {
    throw createBusinessError("INVALID_PRODUCT_ID", "商品参数无效");
  }
  const existing = await getProductById(productId);
  const product = normalizeProduct(params.product, existing);
  if (product.productType === PRODUCT_TYPE.SINGLE) await getCategoryById(product.categoryId);
  await ensurePackageCodeAvailable(product.packageCode, productId);
  const changed = await db.collection(PRODUCTS).where(legacyWhere(db, { _id: productId })).update({
    data: Object.assign({}, product, { updatedAt: db.serverDate() })
  });
  if (changed?.stats?.updated !== 1) throw createBusinessError("PRODUCT_NOT_FOUND", "商品状态已变化，请刷新重试");
  return { productId };
}

async function ensureOfficialPackages(params, context) {
  await assertAdmin(context);
  const initialStock = Number(params.initialStock);
  if (!Number.isInteger(initialStock) || initialStock < 0) {
    throw createBusinessError("INVALID_STOCK", "请输入套餐初始库存");
  }
  const results = [];
  for (const seed of OFFICIAL_PACKAGES) {
    const existingResult = await db.collection(PRODUCTS).where(legacyWhere(db, { packageCode: seed.packageCode })).limit(1).get();
    const existing = existingResult.data[0];
    if (existing) {
      results.push({ productId: existing._id, packageCode: seed.packageCode, action: "unchanged" });
    } else {
      const product = normalizeProduct(Object.assign({ categoryId: "", coverImage: "", detailImages: [], description: "", tags: [], stock: initialStock }, seed));
      const added = await db.collection(PRODUCTS).add({ data: Object.assign({}, product, { createdAt: db.serverDate(), updatedAt: db.serverDate() }) });
      results.push({ productId: added._id, packageCode: seed.packageCode, action: "created" });
    }
  }
  return { packages: results };
}

async function setProductEnabled(params, context) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId || typeof params.enabled !== "boolean") {
    throw createBusinessError("INVALID_REQUEST", "商品状态参数无效");
  }
  await getProductById(productId);
  const changed = await db.collection(PRODUCTS).where(legacyWhere(db, { _id: productId })).update({
    data: { enabled: params.enabled, updatedAt: db.serverDate() }
  });
  if (changed?.stats?.updated !== 1) throw createBusinessError("PRODUCT_NOT_FOUND", "商品状态已变化，请刷新重试");
  return { productId, enabled: params.enabled };
}

async function setProductRecommended(params, context) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId || typeof params.recommended !== "boolean") {
    throw createBusinessError("INVALID_REQUEST", "商品推荐状态参数无效");
  }
  await getProductById(productId);
  const changed = await db.collection(PRODUCTS).where(legacyWhere(db, { _id: productId })).update({
    data: { recommended: params.recommended, updatedAt: db.serverDate() }
  });
  if (changed?.stats?.updated !== 1) throw createBusinessError("PRODUCT_NOT_FOUND", "商品状态已变化，请刷新重试");
  return { productId, recommended: params.recommended };
}

async function deleteProduct(params, context) {
  await assertAdmin(context);
  const productId = normalizeText(params.productId, 100);
  if (!productId) {
    throw createBusinessError("INVALID_PRODUCT_ID", "商品参数无效");
  }
  await getProductById(productId);
  const changed = await db.collection(PRODUCTS).where(legacyWhere(db, { _id: productId })).remove();
  if (changed?.stats?.removed !== 1) throw createBusinessError("PRODUCT_NOT_FOUND", "商品状态已变化，请刷新重试");
  return { productId };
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
  try {
    const params = getParams(event);
    let data;
    switch (params.action) {
      case "listProducts": data = await listProducts(params, context); break;
      case "getProduct": data = await getProduct(params, context); break;
      case "uploadProductImage": data = await uploadProductImage(params, context); break;
      case "createProduct": data = await createProduct(params, context); break;
      case "updateProduct": data = await updateProduct(params, context); break;
      case "setProductEnabled": data = await setProductEnabled(params, context); break;
      case "setProductRecommended": data = await setProductRecommended(params, context); break;
      case "deleteProduct": data = await deleteProduct(params, context); break;
      case "ensureOfficialPackages": data = await ensureOfficialPackages(params, context); break;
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
    console.error("adminProductApi failed", error);
    return failure("INTERNAL_ERROR", "商品管理服务暂不可用，请稍后重试");
  }
};
