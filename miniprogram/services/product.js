const { fenToYuan } = require("../utils/money");
const cloud = require("../utils/cloud");

const DEFAULT_STOREFRONT_CONFIG = Object.freeze({
  storefrontMode: "PACKAGE_ONLY",
  heroImage: "",
  heroTitle: "臻颜少女",
  heroSubtitle: "精选品牌方案",
  heroButtonText: "查看方案",
  heroButtonLink: "/pages/category/index",
  noticeText: "欢迎加入臻颜少女"
});
let storefrontConfigCache = null;
let storefrontConfigPromise = null;

function callProductApi(action, data) {
  return cloud.callFunction({
    name: "productApi",
    data: Object.assign({ action }, data || {})
  }).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(result.message || "商品服务暂不可用");
      error.code = result.code || "SERVICE_UNAVAILABLE";
      throw error;
    }
    return result.data;
  }).catch((error) => {
    if (error.code) {
      throw error;
    }
    const networkError = new Error("网络异常，请稍后重试");
    networkError.code = "NETWORK_ERROR";
    throw networkError;
  });
}

function formatPriceDisplay(value) {
  return fenToYuan(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function normalizeDisplayText(value) {
  return String(value || "").trim().replace(/[\s·•・,，、;；|/]+/g, "");
}

function toViewProduct(product) {
  const source = product || {};
  const productType = String(source.productType || "").toUpperCase() === "PACKAGE" ? "PACKAGE" : "SINGLE";
  const saleMode = String(source.saleMode || "").toLowerCase() === "package" ? "package" : (productType === "PACKAGE" ? "plan" : "normal");
  const isGroupSale = saleMode === "package";
  const packageUnit = String(source.packageUnit || "组");
  const packageQuantity = Number.isInteger(Number(source.packageQuantity)) && Number(source.packageQuantity) >= 1 ? Number(source.packageQuantity) : 1;
  const minPackageBuy = Number.isInteger(Number(source.minPackageBuy)) && Number(source.minPackageBuy) >= 1 ? Number(source.minPackageBuy) : 1;
  const maxPackageBuy = Number.isInteger(Number(source.maxPackageBuy)) && Number(source.maxPackageBuy) >= 1 ? Number(source.maxPackageBuy) : 0;
  const coverImage = String(source.coverImage || source.mainImage || "");
  const imageList = (Array.isArray(source.detailImages) ? source.detailImages : (Array.isArray(source.images) ? source.images : [])).filter(Boolean);
  if (coverImage && imageList.indexOf(coverImage) === -1) {
    imageList.unshift(coverImage);
  }
  const packageSummary = buildPackageSummary(source);
  const subtitle = String(source.subtitle || "").trim();
  const displaySubtitle = productType === "PACKAGE"
    && normalizeDisplayText(subtitle) === normalizeDisplayText(packageSummary)
    ? ""
    : subtitle;
  return Object.assign({}, source, {
    priceYuan: fenToYuan(source.priceFen),
    priceDisplay: formatPriceDisplay(source.priceFen),
    originalPriceYuan: fenToYuan(source.originalPriceFen),
    imageList,
    coverImage,
    tags: Array.isArray(source.tags) ? source.tags : [],
    productType,
    isPackage: productType === "PACKAGE",
    saleMode,
    isGroupSale,
    saleUnit: isGroupSale ? packageUnit : (productType === "PACKAGE" ? "套" : "件"),
    minPurchaseQuantity: Number.isInteger(Number(source.minPurchaseQuantity)) && Number(source.minPurchaseQuantity) >= 1 ? Number(source.minPurchaseQuantity) : 1,
    packageUnit,
    packageQuantity,
    packagePriceFen: Number.isInteger(Number(source.packagePriceFen)) ? Number(source.packagePriceFen) : Number(source.priceFen),
    minPackageBuy,
    maxPackageBuy,
    purchaseMinimum: isGroupSale ? minPackageBuy : (Number.isInteger(Number(source.minPurchaseQuantity)) && Number(source.minPurchaseQuantity) >= 1 ? Number(source.minPurchaseQuantity) : 1),
    packageItems: Array.isArray(source.packageItems) ? source.packageItems : [],
    salesCount: Number(source.salesCount) || 0,
    salesUnit: productType === "PACKAGE" ? "单" : (isGroupSale ? packageUnit : "件"),
    displaySubtitle,
    packageSummary,
    saleSummary: isGroupSale ? `${packageQuantity}盒/${packageUnit}` : ""
  });
}

function buildPackageSummary(product) {
  const source = product || {};
  const items = Array.isArray(source.packageItems) ? source.packageItems : [];
  if (String(source.productType || "").toUpperCase() !== "PACKAGE") return "";
  const quantities = items.map((item) => Number(item.quantity) || 0);
  const sameQuantity = quantities.length && quantities.every((quantity) => quantity === quantities[0]);
  return sameQuantity
    ? `${items.length}类套组 · 每类${quantities[0]}盒 · 共${Number(source.totalBoxes) || 0}盒`
    : `${items.length}类套组 · 共${Number(source.totalBoxes) || 0}盒`;
}

function normalizeStorefrontConfig(value) {
  const source = value || {};
  return Object.assign({}, DEFAULT_STOREFRONT_CONFIG, source, {
    storefrontMode: String(source.storefrontMode || "").toUpperCase() === "MIXED" ? "MIXED" : "PACKAGE_ONLY"
  });
}

function getStorefrontConfig(options) {
  const refresh = options && options.refresh === true;
  if (!refresh && storefrontConfigCache) return Promise.resolve(storefrontConfigCache);
  if (storefrontConfigPromise) return storefrontConfigPromise;
  storefrontConfigPromise = callProductApi("getStorefrontConfig").then((data) => {
    storefrontConfigCache = normalizeStorefrontConfig(data);
    return storefrontConfigCache;
  }).finally(() => { storefrontConfigPromise = null; });
  return storefrontConfigPromise;
}

function getCategories() {
  return callProductApi("getCategories");
}

function getProducts(options) {
  return callProductApi("getProducts", options).then((result) => Object.assign({}, result, {
    list: (result.list || []).map(toViewProduct)
  }));
}

function getRecommendedProducts(options) {
  return getProducts(Object.assign({ recommended: true, page: 1, pageSize: 6 }, options || {}));
}

function getProductDetail(productId) {
  return callProductApi("getProductDetail", { productId }).then(toViewProduct);
}

function validateCheckout(items) {
  return callProductApi("validateCheckout", { items }).then((result) => {
    const checkoutItems = (result.items || []).map((item) => Object.assign({}, item, {
      priceYuan: fenToYuan(item.priceFen),
      priceDisplay: formatPriceDisplay(item.priceFen),
      subtotalYuan: fenToYuan(item.subtotalFen),
      isPackage: String(item.productType || "").toUpperCase() === "PACKAGE",
      isGroupSale: String(item.saleMode || "").toLowerCase() === "package",
      saleUnit: item.saleUnit || "件",
      saleSummary: String(item.saleMode || "").toLowerCase() === "package" ? `${Number(item.packageQuantity) || 1}盒/${item.packageUnit || "组"}` : "",
      packageSummary: buildPackageSummary(item)
    }));
    return Object.assign({}, result, {
      items: checkoutItems,
      goodsAmountYuan: fenToYuan(result.goodsAmountFen)
    });
  });
}

function validateCart(items) {
  return callProductApi("validateCart", { items }).then((result) => Object.assign({}, result, {
    items: (result.items || []).map((item) => Object.assign({}, item, {
      product: item.product ? toViewProduct(item.product) : null
    }))
  }));
}

function searchProducts(keyword, options) {
  const normalizedKeyword = String(keyword || "").trim();
  if (!normalizedKeyword) {
    return Promise.resolve({ list: [], page: 1, pageSize: 20, total: 0, hasMore: false });
  }
  console.log("[productService] search:", normalizedKeyword);
  return getProducts(Object.assign({ keyword: normalizedKeyword, page: 1, pageSize: 20 }, options || {}));
}

module.exports = {
  DEFAULT_STOREFRONT_CONFIG,
  getStorefrontConfig,
  getCategories,
  getProducts,
  getRecommendedProducts,
  getProductDetail,
  validateCart,
  validateCheckout,
  searchProducts
};
