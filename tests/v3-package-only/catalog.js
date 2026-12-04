const assert = require("assert");
const Module = require("module");
const products = [
  { _id: "legacy", productType: "PACKAGE", packageCode: "PRINCIPAL", priceFen: 995000, enabled: true, stock: 4 },
  { _id: "new", productType: "PACKAGE", economicDomain: "V3", packageCode: "PRINCIPAL", priceFen: 995000, enabled: true, stock: 4, performanceConfig: { agentUpgradeEligible: true, teamPerformanceEligible: true, directRecruitEligible: true }, rewardConfig: { directEligible: true } }
];
let salesMatch, adminAllowed = true;
let productCodeControl;
const db = { command: { inc: (value) => value, in: (values) => ({ in: values }), or: (...branches) => ({ branches }), aggregate: { sum: (value) => value } },
  RegExp: function ({ regexp, options }) { return new RegExp(regexp, options); }, collection(name) {
  let filter = {}, limit = 100, offset = 0;
  const matches = (row, query) => Object.entries(query).every(([key, value]) => {
    if (value instanceof RegExp) return typeof row[key] === "string" && value.test(row[key]);
    return value?.in ? value.in.includes(row[key]) : row[key] === value;
  });
  const rows = name === "products" ? products : name === "v3ProductCodeControl" && productCodeControl ? [productCodeControl] : [];
  const matching = () => rows.filter((row) => (filter.branches || [filter]).some((query) => matches(row, query)));
  const q = { where(value) { filter = value; return q; }, orderBy() { return q; }, limit(value) { limit = value; return q; }, skip(value) { offset = value; return q; },
    async count() { return { total: matching().length }; }, async get() { return { data: matching().slice(offset, offset + limit) }; },
    async add({ data }) {
      assert.equal(name, "products");
      const _id = "seed-" + products.length;
      products.push({ ...data, _id });
      return { _id };
    },
    async update({ data }) {
      const found = matching();
      found.forEach((row) => Object.assign(row, data));
      return { stats: { updated: found.length } };
    },
    doc(id) { return { async update({ data }) {
      const product = rows.find((row) => row._id === id);
      if (product) Object.assign(product, data);
      return { stats: { updated: Number(Boolean(product)) } };
    } }; },
    aggregate() { const a = { match(value) { if (!salesMatch) salesMatch = value; return a; }, unwind() { return a; }, group() { return a; }, async end() { return { list: [] }; } }; return a; }
  }; return q;
}, serverDate: () => new Date(), async runTransaction(callback) { return { result: await callback(this) }; } };
let uploaded;
const cloud = { init() {}, database: () => db, async uploadFile({ fileContent }) {
  uploaded = fileContent.length;
  return { fileID: "cloud://test/image" };
} };
const orig = Module.prototype.require; let api, adminApi;
try {
  Module.prototype.require = function(name) {
    if (name === "wx-server-sdk") return cloud;
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: adminAllowed, identity: { uid: "fixture" } }) };
    return orig.apply(this, arguments);
  };
  api = require("../../cloudfunctions/productApi/index.js");
  adminApi = require("../../cloudfunctions/adminProductApi/index.js");
}
finally { Module.prototype.require = orig; }
async function main() {
  const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  const list = await api.main({ action: "getProducts" }, ctx);
  assert.strictEqual(list.success, true);
  assert.deepStrictEqual(list.data.list.map((row) => row._id), ["new"]);
  assert.strictEqual(salesMatch.economicDomain, "V3");
  assert.strictEqual((await api.main({ action: "getProductDetail", productId: "legacy" }, ctx)).code, "PRODUCT_UNAVAILABLE");
  assert.strictEqual((await api.main({ action: "validateCheckout", items: [{ productId: "legacy", quantity: 1 }] }, ctx)).code, "V3_PRODUCT_REQUIRED");
  assert.strictEqual((await api.main({ action: "validateCheckout", items: [{ productId: "new", quantity: 2 }] }, ctx)).data.goodsAmountFen, 1990000);
  assert.strictEqual((await api.main({ action: "validateCheckout", items: [{ productId: "new", quantity: Number.MAX_SAFE_INTEGER + 1 }] }, ctx)).code, "INVALID_QUANTITY");
  assert.strictEqual((await api.main({ action: "validateCheckout", items: [{ productId: "new", quantity: Number.MAX_SAFE_INTEGER }, { productId: "new", quantity: 1 }] }, ctx)).code, "INVALID_QUANTITY");
  products[1].stock = Number.MAX_SAFE_INTEGER;
  assert.strictEqual((await api.main({ action: "validateCheckout", items: [{ productId: "new", quantity: Number.MAX_SAFE_INTEGER }] }, ctx)).code, "INVALID_CHECKOUT_AMOUNT");
  products[1].priceFen = 0;
  assert.strictEqual((await api.main({ action: "validateCheckout", items: [{ productId: "new", quantity: 1 }] }, ctx)).code, "INVALID_PRODUCT_DATA");
  const imageLimit = 4 * 1024 * 1024;
  const imageUpload = (size) => ({ action: "uploadProductImage", mimeType: "image/png", fileBase64: Buffer.alloc(size).toString("base64") });
  assert.strictEqual((await adminApi.main(imageUpload(imageLimit + 1), ctx)).code, "IMAGE_TOO_LARGE");
  assert.strictEqual(uploaded, undefined);
  const boundary = imageUpload(imageLimit);
  assert(Buffer.byteLength(JSON.stringify(boundary), "utf8") < 6000000);
  assert.strictEqual((await adminApi.main(boundary, ctx)).data.fileID, "cloud://test/image");
  assert.strictEqual(uploaded, imageLimit);
  await verifyFormalImages();
  await verifyFormalPackageSetup();
  await verifyFormalCatalog();
  console.log("V3 catalog isolation tests passed");
}

async function verifyFormalCatalog() {
  const namespace = "cloud1-d0gg4j781065160fc";
  const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_ORDER_RELEASE"];
  const saved = keys.map((key) => process.env[key]);
  const call = (event) => api.main(event, { namespace });
  const checkout = (productId) => call({ action: "validateCheckout", items: [{ productId, quantity: 1 }] });
  const formal = products.find((row) => row._id === "formal-product");
  Object.assign(formal, { enabled: true, packageCode: "MASK", name: "Sample package" });
  Object.assign(products[1], { name: "Sample package", priceFen: 995000 });
  products.push({ ...formal, _id: "mixed-product", name: "Other", subtitle: "Sample", isTestData: true });
  try {
    process.env.TCB_ENV = namespace;
    delete process.env.SCF_NAMESPACE;
    delete process.env.V3_FORMAL_ORDER_RELEASE;
    assert.strictEqual((await call({ action: "getProducts", formal: true })).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    salesMatch = null;
    const list = await call({ action: "getProducts", keyword: "sample", fundDomain: "TEST_SIMULATION" });
    assert.deepStrictEqual(list.data.list.map((row) => row._id), [formal._id]);
    assert.strictEqual(list.data.total, 1);
    assert.strictEqual(salesMatch.economicDomain, "V3");
    assert.strictEqual(salesMatch.fundDomain, "FORMAL");
    assert.strictEqual(salesMatch.isTestData, false);
    for (const productId of ["legacy", "new", "mixed-product"]) {
      assert.strictEqual((await call({ action: "getProductDetail", productId })).code, "PRODUCT_UNAVAILABLE");
      assert.strictEqual((await checkout(productId)).code, "V3_PRODUCT_REQUIRED");
    }
    assert.strictEqual((await call({ action: "getProductDetail", productId: formal._id })).data.coverImage, formal.coverImage);
    assert.strictEqual((await checkout(formal._id)).data.goodsAmountFen, 45000);
    const cart = await call({ action: "validateCart", items: [{ productId: "mixed-product", quantity: 1 }] });
    assert.strictEqual(cart.data.items[0].reasonCode, "PRODUCT_NOT_FOUND");
    assert.strictEqual(cart.data.items[0].product, undefined);
  } finally {
    keys.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    });
  }
}

async function verifyFormalImages() {
  const namespace = "cloud1-d0gg4j781065160fc";
  const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_PRODUCT_IMAGES"];
  const saved = keys.map((key) => process.env[key]);
  const item = { _id: "formal-product", economicDomain: "V3", fundDomain: "FORMAL", isTestData: false, productType: "PACKAGE",
    stock: 7, priceFen: 45000, packageItems: [{ name: "面膜", quantity: 10 }], rewardConfig: { directEligible: true } };
  products.push(item);
  const expectedImages = { coverImage: "", mainImage: "", detailImages: [] };
  const photo = `cloud://${namespace}.test-bucket/products/123_probe.png`;
  const images = { coverImage: photo, mainImage: "", detailImages: [photo] };
  const update = { action: "updateProductImages", productId: item._id, images, expectedImages, stock: 99, priceFen: 1 };
  const call = (event) => adminApi.main(event, { namespace });
  try {
    process.env.TCB_ENV = namespace;
    delete process.env.SCF_NAMESPACE;
    delete process.env.V3_FORMAL_PRODUCT_IMAGES;
    assert.strictEqual((await call({ ...update, formal: true })).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env.V3_FORMAL_PRODUCT_IMAGES = "enabled";
    adminAllowed = false;
    assert.strictEqual((await call(update)).code, "ADMIN_FORBIDDEN");
    adminAllowed = true;
    assert.strictEqual((await call({ action: "updateProduct", productId: item._id })).code, "PRODUCT_IMAGES_ONLY");
    assert.deepStrictEqual((await call({ action: "listProducts" })).data.list.map((row) => row._id), [item._id]);
    assert.strictEqual((await call({ action: "getProduct", productId: item._id })).data.product.imagesOnly, true);
    assert.strictEqual((await call({ ...update, productId: "legacy" })).code, "HISTORICAL_PRODUCT_READ_ONLY");
    assert.strictEqual((await call({ ...update, productId: "new" })).code, "V3_PRODUCT_DOMAIN_MISMATCH");
    assert.strictEqual((await call({ ...update, images: { ...images, coverImage: "cloud://test/products/123_wrong.png" } })).code, "INVALID_PRODUCT_IMAGE_FILE");
    assert.strictEqual((await call({ ...update, images: { ...images, coverImage: `cloud://${namespace}.test-bucket/products/../bank.png` } })).code, "INVALID_PRODUCT_IMAGE_FILE");
    assert.strictEqual((await call(update)).data.changed, true);
    assert.strictEqual((await call(update)).data.changed, false);
    assert.strictEqual((await call({ ...update, images: { ...images, coverImage: "" } })).code, "PRODUCT_IMAGES_CHANGED");
    assert.strictEqual(item.coverImage, photo);
    assert.deepStrictEqual(item.detailImages, [photo]);
    assert.deepStrictEqual(item.images, [photo]);
    assert.strictEqual(item.stock, 7);
    assert.strictEqual(item.priceFen, 45000);
    assert.deepStrictEqual(item.rewardConfig, { directEligible: true });
  } finally {
    keys.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    });
  }
}
async function verifyFormalPackageSetup() {
  const namespace = "cloud1-d0gg4j781065160fc";
  const ctx = { namespace };
  const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_PRODUCT_IMAGES", "V3_FORMAL_ORDER_RELEASE"];
  const saved = keys.map((key) => process.env[key]);
  const seed = { action: "ensureOfficialPackages", initialStock: 99, enabled: true };
  const initialProductCount = products.length;
  const admin = (event) => adminApi.main(event, ctx);
  const buyer = (event) => api.main(event, ctx);
  try {
    process.env.TCB_ENV = namespace;
    delete process.env.SCF_NAMESPACE;
    process.env.V3_FORMAL_PRODUCT_IMAGES = "enabled";
    delete process.env.V3_FORMAL_ORDER_RELEASE;
    assert.equal((await admin({ ...seed, V3_FORMAL_ORDER_RELEASE: "enabled" })).code, "PRODUCT_IMAGES_ONLY");
    assert.equal((await admin({ action: "listProducts" })).data.formalCatalog, false);
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    adminAllowed = false;
    assert.equal((await admin(seed)).code, "ADMIN_FORBIDDEN");
    adminAllowed = true;
    assert.equal((await admin(seed)).code, "PRODUCT_CODE_CONTROL_NOT_READY");
    productCodeControl = { _id: "V3_PRODUCT_CODE_LOCK", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true };
    assert.equal((await admin(seed)).code, "PRODUCT_CODE_CONTROL_NOT_READY");
    Object.assign(productCodeControl, { fundDomain: "FORMAL", isTestData: false });
    const before = JSON.stringify(products);
    const seeded = await admin(seed);
    assert.equal(seeded.success, true, JSON.stringify(seeded));
    const codes = seeded.data.packages;
    assert.deepEqual(codes.map((row) => row.packageCode), ["PRINCIPAL", "PARTNER", "MASK"]);
    assert.ok(codes.every((row) => row.action === "created"));
    assert.equal(JSON.stringify(products.slice(0, -3)), before);
    const drafts = codes.map(({ productId }) => products.find((product) => product._id === productId));
    assert.deepEqual(drafts.map((row) => row.priceFen), [995000, 1990000, 45000]);
    assert.ok(drafts.every((row) => row.stock === 0 && row.enabled === false && row.economicDomain === "V3"
      && row.fundDomain === "FORMAL" && row.isTestData === false));
    const mask = drafts[2];
    assert.equal(mask.packageItems[0].quantity, 10);
    assert.equal(mask.performanceConfig.directRecruitEligible, false);
    assert.equal((await buyer({ action: "getProductDetail", productId: mask._id })).code, "PRODUCT_UNAVAILABLE");
    assert.equal((await admin({ action: "listProducts" })).data.formalCatalog, true);
    const ready = { action: "updateFormalPackageAvailability", productId: mask._id,
      stock: 8, enabled: true, expectedStock: 0, expectedEnabled: false, priceFen: 1, fundDomain: "TEST_SIMULATION" };
    assert.equal((await admin({ ...ready, productId: "legacy" })).code, "HISTORICAL_PRODUCT_READ_ONLY");
    assert.equal((await admin({ ...ready, productId: "new" })).code, "V3_PRODUCT_DOMAIN_MISMATCH");
    assert.equal((await admin({ ...ready, stock: Number.MAX_SAFE_INTEGER + 1 })).code, "INVALID_REQUEST");
    mask.priceFen = 1;
    assert.equal((await admin(ready)).code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
    mask.priceFen = 45000;
    assert.equal((await admin(ready)).data.changed, true);
    assert.equal((await admin(ready)).code, "PRODUCT_STOCK_CHANGED");
    assert.equal((await admin({ ...ready, expectedStock: 8, expectedEnabled: true })).data.changed, false);
    assert.equal((await buyer({ action: "validateCheckout", items: [{ productId: mask._id, quantity: 2 }] })).data.goodsAmountFen, 90000);
    assert.ok((await admin(seed)).data.packages.every((row) => row.action === "unchanged"));
    assert.equal(mask.stock, 8);
    assert.equal(mask.enabled, true);
    assert.equal(mask.priceFen, 45000);
    assert.equal(mask.fundDomain, "FORMAL");
    console.log("Formal package setup: scoped seed, stock snapshot, fixed eligibility and buyer checkout passed");
  } finally {
    products.length = initialProductCount;
    productCodeControl = undefined;
    keys.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
