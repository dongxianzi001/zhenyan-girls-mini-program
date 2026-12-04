const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const { createRequire } = require("module");
const path = require("path");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const product = { _id: "old-single", name: "历史单品", productType: "SINGLE", categoryId: "c", enabled: true, priceFen: 4500, stock: 20 };
let writes = 0;
let allowed = true;
let lastAdded;
let concurrentStock;
let packageMatches = [];
const db = {
  command: { in: (ids) => ids, inc: (value) => ({ inc: value }) }, serverDate: () => new Date(),
  async runTransaction(callback) { return { result: await callback(db) }; },
  collection(name) {
    if (name === "v3ProductCodeControl") return { where: () => ({ limit: () => ({ get: async () => ({ data: [{ _id: "V3_PRODUCT_CODE_LOCK", domain: "V3" }] }) }) }), doc: () => ({ update: async () => {} }) };
    let filter = {};
    const query = { where: (value) => { filter = value; return query; }, limit: () => query, get: async () => ({ data: filter.packageCode ? packageMatches : name === "categories" ? [{ _id: "c", enabled: true }]
      : name === "users" ? [{ _id: "u", openid: "trusted", status: "active" }] : name === "orders" ? [] : name === "addresses" ? [{ _id: "address", openid: "trusted" }] : [product] }) };
    query.update = async ({ data }) => {
      if (concurrentStock !== undefined) { product.stock = concurrentStock; concurrentStock = undefined; }
      if (!Object.entries(filter).every(([key, value]) => product[key] === value)) return { stats: { updated: 0 } };
      Object.assign(product, data); writes++; return { stats: { updated: 1 } };
    };
    return Object.assign(query, {
      doc: () => ({ update: async () => { writes++; }, remove: async () => { writes++; } }),
      add: async ({ data }) => { lastAdded = data; writes++; return { _id: "new" }; }
    });
  }
};
function load(name) {
  const file = path.resolve(__dirname, "../../cloudfunctions", name, "index.js");
  const localRequire = createRequire(file);
  const sandbox = { exports: {}, console, process: { env: {} }, Buffer, require: (id) => {
    if (id === "wx-server-sdk") return { init() {}, database: () => db, getWXContext: () => ({ OPENID: "trusted" }),
      callFunction: async () => ({ result: { success: true, data: { items: [{ productType: "SINGLE" }] } } }) };
    if (id === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: allowed }) };
    return localRequire(id);
  } };
  vm.runInNewContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  return sandbox.exports;
}
async function main() {
  const api = load("productApi");
  const admin = load("adminProductApi");
  for (const overrides of [{}, { productType: "PACKAGE", priceFen: 1 }]) {
    const response = await api.main({ action: "validateCheckout", items: [{ productId: product._id, quantity: 1, ...overrides }] }, context);
    assert.strictEqual(response.code, "V3_PACKAGE_ONLY");
  }
  assert.strictEqual((await admin.main({ action: "createProduct", product }, context)).code, "V3_PACKAGE_ONLY");
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, product: { enabled: true } }, context)).code, "HISTORICAL_PRODUCT_READ_ONLY");
  assert.strictEqual((await admin.main({ action: "setProductEnabled", productId: product._id, enabled: true }, context)).code, "HISTORICAL_PRODUCT_READ_ONLY");
  assert.strictEqual(writes, 0);
  const orderApi = load("orderApi");
  const orderResult = await orderApi.main({ action: "createOrder", clientRequestId: "single-attempt", addressId: "address", items: [{ productId: product._id, quantity: 1 }] }, context);
  assert.strictEqual(orderResult.code, "V3_PACKAGE_ONLY");
  assert.strictEqual(writes, 0);
  for (const action of ["setProductEnabled", "setProductRecommended", "deleteProduct"]) {
    assert.strictEqual((await admin.main({ action, productId: product._id, enabled: false, recommended: false }, context)).code, "HISTORICAL_PRODUCT_READ_ONLY");
  }
  assert.strictEqual(writes, 0);
  const { OFFICIAL_PACKAGES, getPerformanceConfig, buildPackageOrderSnapshot } = require("../../cloudfunctions/shared/product-model");
  assert.strictEqual(OFFICIAL_PACKAGES.length, 3);
  const mask = OFFICIAL_PACKAGES.find((item) => item.packageCode === "MASK");
  assert.strictEqual(mask.priceFen, 45000);
  assert.strictEqual(mask.totalBoxes, 10);
  assert.strictEqual(mask.rewardConfig.directEligible, true);
  assert.strictEqual(getPerformanceConfig(mask.performanceConfig, mask.rewardConfig, mask.productType).directRecruitEligible, false);
  assert.strictEqual(buildPackageOrderSnapshot(mask).performanceConfigSnapshot.agentUpgradeEligible, true);
  assert.strictEqual(buildPackageOrderSnapshot(mask).performanceConfigSnapshot.teamPerformanceEligible, true);
  const maskRequest = { ...mask, stock: 10, performanceConfig: { ...mask.performanceConfig, directRecruitEligible: true } };
  assert.strictEqual((await admin.main({ action: "createProduct", product: maskRequest }, context)).success, true);
  assert.strictEqual(lastAdded.performanceConfig.directRecruitEligible, false);
  assert.strictEqual(lastAdded.economicDomain, "V3");
  assert.strictEqual(lastAdded.rewardConfig.rewardBaseFen, 45000);
  const principal = OFFICIAL_PACKAGES.find((item) => item.packageCode === "PRINCIPAL");
  assert.strictEqual((await admin.main({ action: "createProduct", product: { ...principal, stock: 10, performanceConfig: { ...principal.performanceConfig, directRecruitEligible: false } } }, context)).success, true);
  assert.strictEqual(lastAdded.performanceConfig.directRecruitEligible, true);
  const fixedWrites = writes;
  for (const bad of [{ ...mask, priceFen: 1 }, { ...mask, packageItems: [{ name: "面膜", quantity: 1 }] },
    { ...mask, packageItems: [{ name: "面膜", quantity: 5 }, { name: "其他", quantity: 5 }] },
    { ...mask, rewardConfig: { ...mask.rewardConfig, directEligible: false } },
    { ...mask, performanceConfig: { ...mask.performanceConfig, teamPerformanceEligible: false } }]) {
    assert.strictEqual((await admin.main({ action: "createProduct", product: { ...bad, stock: 10 } }, context)).code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
  }
  assert.strictEqual(writes, fixedWrites);
  const newPackage = { ...mask, packageCode: "NEW_PACKAGE", stock: 10,
    rewardConfig: { directEligible: false }, performanceConfig: { teamPerformanceEligible: false, agentUpgradeEligible: true, directRecruitEligible: false } };
  const writesBeforePrice = writes;
  assert.strictEqual((await admin.main({ action: "createProduct", product: { ...newPackage, priceFen: 0, enabled: true } }, context)).code, "INVALID_SALE_PRICE");
  assert.strictEqual(writes, writesBeforePrice);
  const writesBeforeConfig = writes;
  const incomplete = { ...newPackage, performanceConfig: { teamPerformanceEligible: false, agentUpgradeEligible: true } };
  assert.strictEqual((await admin.main({ action: "createProduct", product: incomplete }, context)).code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
  assert.strictEqual(writes, writesBeforeConfig);
  assert.strictEqual((await admin.main({ action: "createProduct", product: newPackage }, context)).success, true);
  assert.strictEqual(lastAdded.rewardConfig.directEligible, false);
  assert.strictEqual(lastAdded.performanceConfig.teamPerformanceEligible, false);
  assert.strictEqual(lastAdded.performanceConfig.agentUpgradeEligible, true);
  Object.assign(product, principal, { _id: "old-single", stock: 10, enabled: true, economicDomain: "V3" });
  packageMatches = [{ _id: product._id }, { _id: "duplicate" }];
  const beforeDuplicate = writes;
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, expectedStock: 10, product: { name: "编辑" } }, context)).code, "PACKAGE_CODE_EXISTS");
  assert.strictEqual(writes, beforeDuplicate);
  packageMatches = [];
  const writesBeforeV3 = writes;
  assert.strictEqual((await admin.main({ action: "setProductEnabled", productId: product._id, enabled: false }, context)).success, true);
  assert.strictEqual(writes, writesBeforeV3 + 1);
  product.priceFen = 1;
  assert.strictEqual((await admin.main({ action: "setProductEnabled", productId: product._id, enabled: true }, context)).code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, expectedStock: 10, product: { priceFen: 1 } }, context)).code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
  product.priceFen = principal.priceFen;
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, expectedStock: 10, product: { packageCode: "OTHER", priceFen: 1 } }, context)).code, "OFFICIAL_PACKAGE_CODE_LOCKED");
  assert.strictEqual((await admin.main({ action: "deleteProduct", productId: product._id }, context)).code, "PRODUCT_DELETE_DISABLED");
  assert.strictEqual(writes, writesBeforeV3 + 1);
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, product: { stock: 11 } }, context)).code, "PRODUCT_STOCK_VERSION_REQUIRED");
  concurrentStock = 9;
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, product: { stock: 10 } }, context)).success, true);
  assert.strictEqual(product.stock, 9);
  product.stock = 10;
  concurrentStock = 9;
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, expectedStock: 10, product: { stock: 10 } }, context)).code, "PRODUCT_STOCK_CHANGED");
  assert.strictEqual(product.stock, 9);
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, expectedStock: 9, product: { stock: 12 } }, context)).success, true);
  assert.strictEqual(product.stock, 12);
  const originalItems = structuredClone(product.packageItems);
  const changedItems = [{ name: "调整后的组成", quantity: 2 }];
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, expectedStock: 12,
    expectedPackageItems: originalItems, product: { packageItems: changedItems } }, context)).success, true);
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, expectedStock: 12,
    expectedPackageItems: originalItems, product: { packageItems: originalItems } }, context)).code, "PRODUCT_PACKAGE_CHANGED");
  assert.strictEqual(JSON.stringify(product.packageItems), JSON.stringify(changedItems));
  product.packageItems = originalItems;
  const savedProduct = structuredClone(product);
  product.packageCode = "NEW_PACKAGE";
  delete product.performanceConfig.directRecruitEligible;
  assert.strictEqual((await admin.main({ action: "setProductEnabled", productId: product._id, enabled: true }, context)).code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, expectedStock: 12, product: { name: "编辑" } }, context)).code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
  product.performanceConfig.directRecruitEligible = false;
  product.priceFen = 0;
  assert.strictEqual((await admin.main({ action: "setProductEnabled", productId: product._id, enabled: true }, context)).code, "INVALID_SALE_PRICE");
  assert.strictEqual((await admin.main({ action: "updateProduct", productId: product._id, expectedStock: 12, product: { enabled: true } }, context)).code, "INVALID_SALE_PRICE");
  Object.assign(product, savedProduct);
  const multi = await api.main({ action: "validateCheckout", items: [{ productId: "old-single", quantity: 2 }] }, context);
  assert.strictEqual(multi.success, true);
  assert.strictEqual(multi.data.totalQuantity, 2);
  assert.strictEqual(multi.data.goodsAmountFen, 1990000);
  product.packageCode = "NEW_PACKAGE";
  delete product.performanceConfig.directRecruitEligible;
  assert.strictEqual((await api.main({ action: "validateCheckout", items: [{ productId: product._id, quantity: 1 }] }, context)).code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
  product.performanceConfig.directRecruitEligible = false;
  assert.strictEqual((await api.main({ action: "validateCheckout", items: [{ productId: product._id, quantity: 1 }] }, context)).success, true);
  const writesBeforeForbidden = writes;
  allowed = false;
  assert.strictEqual((await admin.main({ action: "setProductEnabled", productId: product._id, enabled: false }, context)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual(writes, writesBeforeForbidden);
  assert.strictEqual((await api.main({ action: "validateCheckout", items: [] })).code, "TEST_ENVIRONMENT_REQUIRED");
  console.log("V3 package-only server tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
