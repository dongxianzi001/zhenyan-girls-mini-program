// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const PRODUCT_TYPE = Object.freeze({
  PACKAGE: "PACKAGE",
  SINGLE: "SINGLE"
});

const SALE_MODE = Object.freeze({
  NORMAL: "normal",
  PLAN: "plan",
  PACKAGE: "package"
});

const BUSINESS_TYPE = Object.freeze({
  PACKAGE_ORDER: "PACKAGE_ORDER",
  PRODUCT_ORDER: "PRODUCT_ORDER"
});
const SALES_STATUSES = Object.freeze(["PAID", "SHIPPED", "RECEIVED"]);

const PACKAGE_ITEM_NAMES = Object.freeze([
  "轻盈赋活套",
  "逆龄提升套",
  "纤雕紧致套",
  "三型胶原套",
  "胶原焕颜套"
]);

function normalizeProductType(value) {
  const type = String(value || "").toUpperCase();
  return type === PRODUCT_TYPE.PACKAGE ? PRODUCT_TYPE.PACKAGE : PRODUCT_TYPE.SINGLE;
}

function normalizeSaleMode(value, productType) {
  const mode = String(value || "").toLowerCase();
  if (mode === SALE_MODE.PACKAGE) return SALE_MODE.PACKAGE;
  if (mode === SALE_MODE.PLAN) return SALE_MODE.PLAN;
  return normalizeProductType(productType) === PRODUCT_TYPE.PACKAGE ? SALE_MODE.PLAN : SALE_MODE.NORMAL;
}

function isGroupSale(product) {
  return normalizeSaleMode(product && product.saleMode, product && product.productType) === SALE_MODE.PACKAGE;
}

function createPackageItems(quantity) {
  return PACKAGE_ITEM_NAMES.map((name) => ({ name, quantity }));
}

function singleRewardConfig() {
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

function singlePerformanceConfig() {
  return {
    teamPerformanceEligible: true,
    agentUpgradeEligible: true
  };
}

function getRewardEligibility(value) {
  const config = value && typeof value === "object" ? value : {};
  return {
    // Keep existing product and order snapshots valid while new writes use the
    // explicit eligibility fields.
    directEligible: config.directEligible === true || (config.directEligible === undefined && config.directCycleEligible === true),
    cityEligible: config.cityEligible === true || (config.cityEligible === undefined && Number(config.cityRegionRewardFen) > 0),
    provinceEligible: config.provinceEligible === true || (config.provinceEligible === undefined && Number(config.provinceRegionRewardFen) > 0)
  };
}

function normalizeCashRewardConfig(value, productType) {
  if (normalizeProductType(productType) !== PRODUCT_TYPE.PACKAGE) return singleRewardConfig();
  const source = value && typeof value === "object" ? value : {};
  const eligibility = getRewardEligibility(source);
  const cityUmbrellaRewardFen = Number(source.cityUmbrellaRewardFen !== undefined
    ? source.cityUmbrellaRewardFen : source.cityRegionRewardFen) || 0;
  const provinceUmbrellaRewardFen = Number(source.provinceUmbrellaRewardFen !== undefined
    ? source.provinceUmbrellaRewardFen : source.provinceRegionRewardFen) || 0;
  return {
    directEligible: eligibility.directEligible,
    rewardBaseFen: Number(source.rewardBaseFen) || 0,
    cityEligible: eligibility.cityEligible,
    cityRegionRewardFen: cityUmbrellaRewardFen,
    cityUmbrellaRewardFen,
    provinceEligible: eligibility.provinceEligible,
    provinceRegionRewardFen: provinceUmbrellaRewardFen,
    provinceUmbrellaRewardFen
  };
}

function getPerformanceConfig(value, legacyRewardConfig, productType) {
  const config = value && typeof value === "object" ? value : {};
  const legacy = legacyRewardConfig && typeof legacyRewardConfig === "object" ? legacyRewardConfig : {};
  const legacyEligible = normalizeProductType(productType) === PRODUCT_TYPE.PACKAGE && legacy.performanceEligible !== undefined
    ? legacy.performanceEligible !== false
    : true;
  const teamPerformanceEligible = config.teamPerformanceEligible === undefined ? legacyEligible : config.teamPerformanceEligible === true;
  return {
    teamPerformanceEligible,
    directRecruitEligible: normalizeProductType(productType) === PRODUCT_TYPE.PACKAGE && config.directRecruitEligible === true,
    agentUpgradeEligible: config.agentUpgradeEligible === undefined ? teamPerformanceEligible : config.agentUpgradeEligible === true
  };
}

function isSalesStatus(status) {
  return SALES_STATUSES.includes(String(status || ""));
}

function validatePackageCheckout(items, productMap) {
  const source = Array.isArray(items) ? items : [];
  const packages = source.filter((item) => normalizeProductType(productMap[item.productId] && productMap[item.productId].productType) === PRODUCT_TYPE.PACKAGE);
  return !packages.length || (source.length === 1 && packages.length === 1
    && Number.isSafeInteger(Number(packages[0].quantity)) && Number(packages[0].quantity) >= 1);
}

function buildPackageOrderSnapshot(product) {
  return {
    businessType: BUSINESS_TYPE.PACKAGE_ORDER,
    productType: PRODUCT_TYPE.PACKAGE,
    saleMode: SALE_MODE.PLAN,
    productId: product._id,
    packageCode: String(product.packageCode || ""),
    packageName: String(product.name || ""),
    packagePriceFen: Number(product.priceFen) || 0,
    packageItemsSnapshot: Array.isArray(product.packageItems) ? product.packageItems.map((item) => ({ name: item.name, quantity: item.quantity })) : [],
    totalBoxes: Number(product.totalBoxes) || 0,
    rewardConfigSnapshot: normalizeCashRewardConfig(product.rewardConfig, product.productType),
    performanceConfigSnapshot: getPerformanceConfig(product.performanceConfig, product.rewardConfig, product.productType),
    coverImageSnapshot: String(product.coverImage || "")
  };
}

function buildSharePath(productId, inviteCode) {
  let path = `/pages/product-detail/index?id=${encodeURIComponent(String(productId || ""))}`;
  if (inviteCode) path += `&inviteCode=${encodeURIComponent(String(inviteCode))}`;
  return path;
}

const OFFICIAL_PACKAGES = Object.freeze([
  {
    name: "臻颜少女主理人方案",
    subtitle: "5类套组 · 每类15盒 · 共75盒",
    productType: PRODUCT_TYPE.PACKAGE,
    saleMode: SALE_MODE.PLAN,
    packageCode: "PRINCIPAL",
    priceFen: 995000,
    originalPriceFen: 0,
    packageItems: createPackageItems(15),
    totalBoxes: 75,
    rewardConfig: {
      directEligible: true,
      rewardBaseFen: 995000,
      cityEligible: false,
      cityRegionRewardFen: 0,
      cityUmbrellaRewardFen: 0,
      provinceEligible: false,
      provinceRegionRewardFen: 0,
      provinceUmbrellaRewardFen: 0
    },
    performanceConfig: Object.assign(singlePerformanceConfig(), { directRecruitEligible: true }),
    enabled: true,
    recommended: true,
    sort: 200
  },
  {
    name: "臻颜少女合伙人方案",
    subtitle: "5类套组 · 每类35盒 · 共175盒",
    productType: PRODUCT_TYPE.PACKAGE,
    saleMode: SALE_MODE.PLAN,
    packageCode: "PARTNER",
    priceFen: 1990000,
    originalPriceFen: 0,
    packageItems: createPackageItems(35),
    totalBoxes: 175,
    rewardConfig: {
      directEligible: true,
      rewardBaseFen: 1990000,
      cityEligible: false,
      cityRegionRewardFen: 0,
      cityUmbrellaRewardFen: 0,
      provinceEligible: false,
      provinceRegionRewardFen: 0,
      provinceUmbrellaRewardFen: 0
    },
    performanceConfig: Object.assign(singlePerformanceConfig(), { directRecruitEligible: true }),
    enabled: true,
    recommended: true,
    sort: 190
  },
  {
    name: "童颜肌底面膜套餐",
    subtitle: "10盒/组",
    productType: PRODUCT_TYPE.PACKAGE,
    saleMode: SALE_MODE.PLAN,
    packageCode: "MASK",
    priceFen: 45000,
    originalPriceFen: 0,
    packageItems: [{ name: "童颜肌底面膜", quantity: 10 }],
    totalBoxes: 10,
    rewardConfig: Object.assign(singleRewardConfig(), { directEligible: true, rewardBaseFen: 45000 }),
    performanceConfig: Object.assign(singlePerformanceConfig(), { directRecruitEligible: false }),
    enabled: true,
    recommended: true,
    sort: 180
  }
]);

module.exports = {
  BUSINESS_TYPE,
  OFFICIAL_PACKAGES,
  PRODUCT_TYPE,
  SALE_MODE,
  SALES_STATUSES,
  buildPackageOrderSnapshot,
  buildSharePath,
  getPerformanceConfig,
  normalizeCashRewardConfig,
  getRewardEligibility,
  isSalesStatus,
  isGroupSale,
  normalizeSaleMode,
  normalizeProductType,
  singleRewardConfig,
  singlePerformanceConfig,
  validatePackageCheckout
};
