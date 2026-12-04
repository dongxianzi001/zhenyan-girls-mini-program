const { isTestRuntime } = require("./_shared/test-runtime");
const { isFormalOrderRuntime, matchesFundDomain } = require("./_shared/v3-formal-order-runtime");
const cloud = require("wx-server-sdk");
const { PRODUCT_TYPE, SALE_MODE, SALES_STATUSES, getPerformanceConfig, normalizeCashRewardConfig, normalizeProductType, normalizeSaleMode, singlePerformanceConfig, singleRewardConfig, validatePackageCheckout } = require("./_shared/product-model");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const command = db.command;
const aggregate = command.aggregate;
const MAX_PAGE_SIZE = 50;
const FORMAL_FUND_SCOPE = { fundDomain: "FORMAL", isTestData: false };
const STOREFRONT_SETTING_KEYS = ["storefrontMode", "heroImage", "heroTitle", "heroSubtitle", "heroButtonText", "heroButtonLink", "noticeText"];
const DEFAULT_STOREFRONT_CONFIG = {
  storefrontMode: "PACKAGE_ONLY",
  heroImage: "",
  heroTitle: "臻颜少女",
  heroSubtitle: "精选品牌方案",
  heroButtonText: "查看方案",
  heroButtonLink: "/pages/category/index",
  noticeText: "欢迎加入臻颜少女"
};

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }
function createBusinessError(code, message) { const error = new Error(message); error.isBusinessError = true; error.code = code; return error; }
function normalizePage(value, fallback) { const number = Number(value); return Number.isInteger(number) && number > 0 ? number : fallback; }
function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function normalizeDisplayText(value, fallback, maxLength) {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text.slice(0, maxLength) : fallback;
}

function getMinPurchaseQuantity(product) {
  const value = Number(product && product.minPurchaseQuantity);
  return Number.isInteger(value) && value >= 1 ? value : 1;
}

function getGroupSaleConfig(product) {
  const saleMode = normalizeSaleMode(product && product.saleMode, product && product.productType);
  const packageQuantity = Number(product && product.packageQuantity);
  const packagePriceFen = Number(product && product.packagePriceFen);
  const minPackageBuy = Number(product && product.minPackageBuy);
  const maxPackageBuy = Number(product && product.maxPackageBuy);
  return {
    saleMode,
    isGroupSale: saleMode === SALE_MODE.PACKAGE,
    packageUnit: String(product && product.packageUnit || "组").trim().slice(0, 10) || "组",
    packageQuantity: Number.isInteger(packageQuantity) && packageQuantity >= 1 ? packageQuantity : 1,
    packagePriceFen: Number.isInteger(packagePriceFen) && packagePriceFen >= 0 ? packagePriceFen : Number(product && product.priceFen),
    minPackageBuy: Number.isInteger(minPackageBuy) && minPackageBuy >= 1 ? minPackageBuy : 1,
    maxPackageBuy: Number.isInteger(maxPackageBuy) && maxPackageBuy >= 1 ? maxPackageBuy : 0
  };
}

function getSalePriceFen(product) {
  const config = getGroupSaleConfig(product);
  return config.isGroupSale ? config.packagePriceFen : Number(product && product.priceFen);
}

function getPurchaseRuleError(product, quantity) {
  const group = getGroupSaleConfig(product);
  if (group.isGroupSale) {
    if (quantity < group.minPackageBuy) return createBusinessError("MIN_PACKAGE_BUY_NOT_MET", `该商品最低购买 ${group.minPackageBuy}${group.packageUnit}`);
    if (group.maxPackageBuy && quantity > group.maxPackageBuy) return createBusinessError("MAX_PACKAGE_BUY_EXCEEDED", `该商品最多购买 ${group.maxPackageBuy}${group.packageUnit}`);
    return null;
  }
  if (quantity < getMinPurchaseQuantity(product)) return createBusinessError("MIN_PURCHASE_QUANTITY_NOT_MET", `该商品最低购买数量为 ${getMinPurchaseQuantity(product)}`);
  return null;
}

async function getStorefrontConfig() {
  const result = await db.collection("systemSettings").where({ key: command.in(STOREFRONT_SETTING_KEYS) }).limit(STOREFRONT_SETTING_KEYS.length).get();
  const values = (result.data || []).reduce((map, item) => { map[item.key] = item.value; return map; }, {});
  const mode = String(values.storefrontMode || "").toUpperCase() === "MIXED" ? "MIXED" : "PACKAGE_ONLY";
  const buttonLink = normalizeDisplayText(values.heroButtonLink, DEFAULT_STOREFRONT_CONFIG.heroButtonLink, 160);
  return {
    storefrontMode: mode,
    heroImage: normalizeDisplayText(values.heroImage, "", 500),
    heroTitle: normalizeDisplayText(values.heroTitle, DEFAULT_STOREFRONT_CONFIG.heroTitle, 30),
    heroSubtitle: normalizeDisplayText(values.heroSubtitle, DEFAULT_STOREFRONT_CONFIG.heroSubtitle, 60),
    heroButtonText: normalizeDisplayText(values.heroButtonText, DEFAULT_STOREFRONT_CONFIG.heroButtonText, 20),
    heroButtonLink: buttonLink.startsWith("/") ? buttonLink : DEFAULT_STOREFRONT_CONFIG.heroButtonLink,
    noticeText: normalizeDisplayText(values.noticeText, DEFAULT_STOREFRONT_CONFIG.noticeText, 80)
  };
}

function buildProductQuery(params, formal) {
  const base = { enabled: true, productType: PRODUCT_TYPE.PACKAGE, economicDomain: "V3" };
  if (formal) Object.assign(base, FORMAL_FUND_SCOPE);
  const categoryId = String(params.categoryId || "").trim();
  const keyword = String(params.keyword || "").trim();
  const productType = String(params.productType || "").trim().toUpperCase();
  if (categoryId) base.categoryId = categoryId;
  if (productType === PRODUCT_TYPE.PACKAGE) base.productType = PRODUCT_TYPE.PACKAGE;
  if (typeof params.recommended === "boolean") base.recommended = params.recommended;
  if (!keyword) return base;
  const expression = new db.RegExp({ regexp: escapeRegExp(keyword), options: "i" });
  return command.or(Object.assign({}, base, { name: expression }), Object.assign({}, base, { subtitle: expression }));
}

function normalizePublicProduct(product, salesCount) {
  const type = normalizeProductType(product.productType);
  const group = getGroupSaleConfig(product);
  const rewardConfig = normalizeCashRewardConfig(product.rewardConfig || singleRewardConfig(), type);
  const performanceConfig = product.performanceConfig && typeof product.performanceConfig === "object"
    ? getPerformanceConfig(product.performanceConfig, product.rewardConfig, type)
    : (type === PRODUCT_TYPE.PACKAGE ? getPerformanceConfig(null, product.rewardConfig, type) : singlePerformanceConfig());
  return Object.assign({}, product, {
    productType: type,
    saleMode: group.saleMode,
    priceFen: getSalePriceFen(product),
    detailImages: Array.isArray(product.detailImages) ? product.detailImages : (Array.isArray(product.images) ? product.images : []),
    packageItems: Array.isArray(product.packageItems) ? product.packageItems : [],
    minPurchaseQuantity: getMinPurchaseQuantity(product),
    packageUnit: group.packageUnit,
    packageQuantity: group.packageQuantity,
    packagePriceFen: group.packagePriceFen,
    minPackageBuy: group.minPackageBuy,
    maxPackageBuy: group.maxPackageBuy,
    rewardConfig,
    performanceConfig,
    salesCount: Number.isInteger(salesCount) ? salesCount : 0
  });
}

async function getSalesCounts(productIds, formal) {
  const ids = Array.from(new Set((productIds || []).filter(Boolean)));
  if (!ids.length) return {};
  const orderScope = { status: command.in(SALES_STATUSES), economicDomain: "V3" };
  if (formal) Object.assign(orderScope, FORMAL_FUND_SCOPE);
  const result = await db.collection("orders").aggregate()
    .match(orderScope)
    .unwind("$items")
    .match({ "items.productId": command.in(ids) })
    .group({ _id: { orderId: "$_id", productId: "$items.productId" }, quantityCount: aggregate.sum("$items.quantity") })
    .group({ _id: "$_id.productId", quantityCount: aggregate.sum("$quantityCount"), orderCount: aggregate.sum(1) })
    .end();
  return (result.list || []).reduce((map, item) => { map[item._id] = { quantityCount: Number(item.quantityCount) || 0, orderCount: Number(item.orderCount) || 0 }; return map; }, {});
}

async function enrichSales(products, formal) {
  const counts = await getSalesCounts(products.map((item) => item._id), formal);
  return products.map((item) => {
    const count = counts[item._id] || { quantityCount: 0, orderCount: 0 };
    return normalizePublicProduct(item, normalizeProductType(item.productType) === PRODUCT_TYPE.PACKAGE ? count.orderCount : count.quantityCount);
  });
}

async function getCategories() {
  const result = await db.collection("categories").where({ enabled: true }).orderBy("sort", "desc").orderBy("createdAt", "asc").get();
  return result.data;
}

async function getProducts(params, formal) {
  const page = normalizePage(params.page, 1);
  const pageSize = Math.min(normalizePage(params.pageSize, 20), MAX_PAGE_SIZE);
  if (String(params.productType || "").trim().toUpperCase() === PRODUCT_TYPE.SINGLE) {
    return { list: [], page, pageSize, total: 0, hasMore: false };
  }
  const collection = db.collection("products").where(buildProductQuery(params, formal));
  const sortBy = String(params.sortBy || "comprehensive");
  const priceOrder = params.priceOrder === "desc" ? "desc" : "asc";
  let listQuery;
  if (sortBy === "sales") listQuery = collection.limit(500);
  else if (sortBy === "price") listQuery = collection.orderBy("priceFen", priceOrder).orderBy("sort", "desc").skip((page - 1) * pageSize).limit(pageSize);
  else listQuery = collection.orderBy("sort", "desc").orderBy("createdAt", "desc").skip((page - 1) * pageSize).limit(pageSize);
  const [countResult, listResult] = await Promise.all([collection.count(), listQuery.get()]);
  let list = await enrichSales(listResult.data || [], formal);
  if (sortBy === "sales") {
    list.sort((a, b) => b.salesCount - a.salesCount || Number(b.sort || 0) - Number(a.sort || 0));
    list = list.slice((page - 1) * pageSize, page * pageSize);
  }
  return { list, page, pageSize, total: countResult.total, hasMore: page * pageSize < countResult.total };
}

async function getProductDetail(params, formal) {
  const productId = String(params.productId || "").trim();
  if (!productId) throw createBusinessError("INVALID_PRODUCT_ID", "商品参数无效");
  const query = { _id: productId, ...buildProductQuery({}, formal) };
  const result = await db.collection("products").where(query).limit(1).get();
  if (!result.data.length) throw createBusinessError("PRODUCT_UNAVAILABLE", "商品不存在或已下架");
  return (await enrichSales(result.data, formal))[0];
}

function normalizeCheckoutItems(items) {
  if (!Array.isArray(items) || !items.length) throw createBusinessError("EMPTY_CHECKOUT", "请选择需要结算的商品");
  if (items.length > 50) throw createBusinessError("TOO_MANY_ITEMS", "结算商品数量过多");
  const quantities = Object.create(null);
  for (const item of items) {
    const productId = String(item && item.productId || "").trim();
    const quantity = Number(item && item.quantity);
    if (!productId || !Number.isSafeInteger(quantity) || quantity < 1) throw createBusinessError("INVALID_QUANTITY", "商品数量无效");
    quantities[productId] = (quantities[productId] || 0) + quantity;
    if (!Number.isSafeInteger(quantities[productId])) throw createBusinessError("INVALID_QUANTITY", "商品数量无效");
  }
  return Object.keys(quantities).map((productId) => ({ productId, quantity: quantities[productId] }));
}

async function validateCheckout(params, formal = false) {
  const checkoutItems = normalizeCheckoutItems(params.items);
  const ids = checkoutItems.map((item) => item.productId);
  const result = await db.collection("products").where({ _id: command.in(ids) }).get();
  const productMap = result.data.reduce((map, item) => { map[item._id] = item; return map; }, {});
  if (!validatePackageCheckout(checkoutItems, productMap)) {
    throw createBusinessError("INVALID_PACKAGE_ORDER", "不同套餐暂不支持合并下单，请分别购买");
  }
  const items = [];
  let totalQuantity = 0;
  let goodsAmountFen = 0;
  for (const checkoutItem of checkoutItems) {
    const product = productMap[checkoutItem.productId];
    if (!product) throw createBusinessError("PRODUCT_NOT_FOUND", "部分商品不存在");
    if (normalizeProductType(product.productType) !== PRODUCT_TYPE.PACKAGE) {
      throw createBusinessError("V3_PACKAGE_ONLY", "V3仅支持套餐销售，普通单品已停止新销售");
    }
    if (product.economicDomain !== "V3" || (formal && !matchesFundDomain(product, true))) {
      throw createBusinessError("V3_PRODUCT_REQUIRED", "该商品不属于当前V3商城");
    }
    if (product.enabled !== true) throw createBusinessError("PRODUCT_DISABLED", "部分商品已下架");
    if (!["PRINCIPAL", "PARTNER", "MASK"].includes(product.packageCode)
      && (!product.rewardConfig || typeof product.rewardConfig.directEligible !== "boolean"
        || !product.performanceConfig || ["teamPerformanceEligible", "agentUpgradeEligible", "directRecruitEligible"]
          .some((key) => typeof product.performanceConfig[key] !== "boolean"))) {
      throw createBusinessError("V3_PACKAGE_CONFIGURATION_NOT_READY", "套餐资格配置不完整，请联系客服");
    }
    const stock = Number(product.stock);
    if (!Number.isSafeInteger(stock) || stock < 0 || checkoutItem.quantity > stock) throw createBusinessError("INSUFFICIENT_STOCK", "部分商品库存不足，请调整数量");
    const purchaseRuleError = getPurchaseRuleError(product, checkoutItem.quantity);
    if (purchaseRuleError) throw purchaseRuleError;
    const group = getGroupSaleConfig(product);
    const priceFen = getSalePriceFen(product);
    if (!Number.isSafeInteger(priceFen) || priceFen <= 0) throw createBusinessError("INVALID_PRODUCT_DATA", "商品价格数据异常");
    const type = normalizeProductType(product.productType);
    const subtotalFen = priceFen * checkoutItem.quantity;
    const actualQuantity = group.isGroupSale ? checkoutItem.quantity * group.packageQuantity : checkoutItem.quantity;
    if (!Number.isSafeInteger(subtotalFen) || !Number.isSafeInteger(actualQuantity)
      || !Number.isSafeInteger(totalQuantity + checkoutItem.quantity) || !Number.isSafeInteger(goodsAmountFen + subtotalFen)) {
      throw createBusinessError("INVALID_CHECKOUT_AMOUNT", "商品数量或金额超出可计算范围");
    }
    items.push({
      productId: product._id, productType: type, name: product.name || "", subtitle: product.subtitle || "",
      coverImage: product.coverImage || "", priceFen, quantity: checkoutItem.quantity, stock, minPurchaseQuantity: getMinPurchaseQuantity(product), subtotalFen,
      saleMode: group.saleMode, saleUnit: group.isGroupSale ? group.packageUnit : (type === PRODUCT_TYPE.PACKAGE ? "套" : "件"),
      packageUnit: group.packageUnit, packageQuantity: group.packageQuantity, packagePriceFen: group.packagePriceFen,
      minPackageBuy: group.minPackageBuy, maxPackageBuy: group.maxPackageBuy,
      actualQuantity,
      packageCode: type === PRODUCT_TYPE.PACKAGE ? String(product.packageCode || "") : "",
      packageItems: type === PRODUCT_TYPE.PACKAGE && Array.isArray(product.packageItems) ? product.packageItems : [],
      totalBoxes: type === PRODUCT_TYPE.PACKAGE ? Number(product.totalBoxes) || 0 : 0,
      rewardConfig: normalizeCashRewardConfig(product.rewardConfig || singleRewardConfig(), type),
      performanceConfig: product.performanceConfig && typeof product.performanceConfig === "object"
        ? getPerformanceConfig(product.performanceConfig, product.rewardConfig, type)
        : (type === PRODUCT_TYPE.PACKAGE ? getPerformanceConfig(null, product.rewardConfig, type) : singlePerformanceConfig())
    });
    totalQuantity += checkoutItem.quantity;
    goodsAmountFen += subtotalFen;
  }
  return { items, totalQuantity, goodsAmountFen, productType: items[0].productType };
}

async function validateCart(params, formal) {
  const cartItems = normalizeCheckoutItems(params.items);
  const ids = cartItems.map((item) => item.productId);
  const query = { _id: command.in(ids) };
  if (formal) Object.assign(query, buildProductQuery({}, true));
  const result = await db.collection("products").where(query).get();
  const productMap = result.data.reduce((map, item) => { map[item._id] = item; return map; }, {});
  return {
    items: cartItems.map((cartItem) => {
      const product = productMap[cartItem.productId];
      if (!product) return { productId: cartItem.productId, quantity: cartItem.quantity, available: false, reasonCode: "PRODUCT_NOT_FOUND", reasonMessage: "商品已不存在" };
      const type = normalizeProductType(product.productType);
      const stock = Number(product.stock);
      const group = getGroupSaleConfig(product);
      let reasonCode = "";
      let reasonMessage = "";
      if (type === PRODUCT_TYPE.PACKAGE) {
        reasonCode = "PACKAGE_CART_NOT_ALLOWED";
        reasonMessage = "套餐请直接购买";
      } else if (product.enabled !== true) {
        reasonCode = "PRODUCT_DISABLED";
        reasonMessage = "商品已下架";
      } else if (!Number.isInteger(stock) || stock < cartItem.quantity) {
        reasonCode = "INSUFFICIENT_STOCK";
        reasonMessage = "库存不足";
      } else {
        const purchaseRuleError = getPurchaseRuleError(product, cartItem.quantity);
        if (purchaseRuleError) {
          reasonCode = purchaseRuleError.code;
          reasonMessage = purchaseRuleError.message;
        }
      }
      return {
        productId: cartItem.productId,
        quantity: cartItem.quantity,
        available: !reasonCode,
        reasonCode,
        reasonMessage,
        product: normalizePublicProduct(product, 0)
      };
    })
  };
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = isFormalOrderRuntime(process.env, context);
  if (!test && !formal) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用商城");
  try {
    const params = event.data && typeof event.data === "object" ? Object.assign({}, event.data, event) : event;
    let data;
    if (params.action === "getStorefrontConfig") data = await getStorefrontConfig();
    else if (params.action === "getCategories") data = await getCategories();
    else if (params.action === "getProducts") data = await getProducts(params, formal);
    else if (params.action === "getProductDetail") data = await getProductDetail(params, formal);
    else if (params.action === "validateCart") data = await validateCart(params, formal);
    else if (params.action === "validateCheckout") data = await validateCheckout(params, formal);
    else return failure("INVALID_ACTION", "不支持的请求类型");
    return success(data);
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    console.error("productApi failed", error);
    return failure("SERVICE_UNAVAILABLE", "服务暂不可用，请稍后重试");
  }
};
