const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function replaceModule(modulePath, exports) {
  const resolved = require.resolve(modulePath);
  const previous = require.cache[resolved];
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
  return () => {
    delete require.cache[resolved];
    if (previous) require.cache[resolved] = previous;
  };
}

async function loadViewProducts(products) {
  const servicePath = path.join(root, "miniprogram/services/product.js");
  const cloudPath = path.join(root, "miniprogram/utils/cloud.js");
  const restoreCloud = replaceModule(cloudPath, {
    callFunction: async () => ({ result: { success: true, data: { list: products } } })
  });
  delete require.cache[require.resolve(servicePath)];
  try {
    return (await require(servicePath).getProducts({})).list;
  } finally {
    delete require.cache[require.resolve(servicePath)];
    restoreCloud();
  }
}

async function loadAdminProductPresentations(products, categoryMap) {
  const servicePath = path.join(root, "miniprogram/services/admin-product.js");
  const pagePath = path.join(root, "miniprogram/pages/admin-products/index.js");
  const restoreService = replaceModule(servicePath, {
    getProducts: async () => ({ list: products, page: 1, hasMore: false })
  });
  const previousPage = global.Page;
  let definition;
  global.Page = (value) => { definition = value; };
  delete require.cache[require.resolve(pagePath)];
  try {
    require(pagePath);
    const page = Object.assign({}, definition, {
      data: Object.assign({}, definition.data, { categoryMap }),
      setData(updates) { Object.assign(this.data, updates); }
    });
    await page.loadProducts(true);
    return page.data.products;
  } finally {
    delete require.cache[require.resolve(pagePath)];
    restoreService();
    global.Page = previousPage;
  }
}

test("PACKAGE subtitle matching its generated summary is hidden after display normalization", async () => {
  const [product] = await loadViewProducts([{
    _id: "package-1",
    productType: "PACKAGE",
    subtitle: "5类套组·每类15盒·共75盒",
    packageItems: Array.from({ length: 5 }, (_, index) => ({ name: `item-${index}`, quantity: 15 })),
    totalBoxes: 75
  }]);
  assert.equal(product.packageSummary, "5类套组 · 每类15盒 · 共75盒");
  assert.equal(product.displaySubtitle, "");
});

test("PACKAGE subtitle with distinct information remains visible", async () => {
  const [product] = await loadViewProducts([{
    _id: "package-2",
    productType: "PACKAGE",
    subtitle: "适合品牌主理人起步",
    packageItems: [{ name: "item", quantity: 15 }],
    totalBoxes: 15
  }]);
  assert.equal(product.displaySubtitle, "适合品牌主理人起步");
});

test("SINGLE subtitle is not affected by PACKAGE display deduplication", async () => {
  const [product] = await loadViewProducts([{ _id: "single-1", productType: "SINGLE", subtitle: "温和清洁" }]);
  assert.equal(product.displaySubtitle, "温和清洁");
});

test("all PACKAGE views render the deduplicated subtitle field", () => {
  [
    "miniprogram/pages/home/index.wxml",
    "miniprogram/pages/plans/index.wxml"
  ].forEach((file) => {
    const view = read(file);
    assert.match(view, /item\.displaySubtitle/);
    assert.doesNotMatch(view, /item\.subtitle/);
  });
  assert.match(read("miniprogram/pages/product-detail/index.js"), /planPosition:\s*product\.isPackage \? product\.displaySubtitle : ""/);
});

test("PACKAGE without a category is presented as a package", async () => {
  const [product] = await loadAdminProductPresentations([{ _id: "package", productType: "PACKAGE", categoryId: "" }], {});
  assert.equal(product.categoryName, "套餐");
  assert.equal(product.categoryDisabled, false);
});

test("PACKAGE with a deleted category degrades to the neutral package label", async () => {
  const [product] = await loadAdminProductPresentations([{ _id: "package", productType: "PACKAGE", categoryId: "deleted" }], {});
  assert.equal(product.categoryName, "套餐");
});

test("SINGLE with a valid category keeps the real category display", async () => {
  const [product] = await loadAdminProductPresentations([{ _id: "single", productType: "SINGLE", categoryId: "skin" }], {
    skin: { _id: "skin", name: "护肤", enabled: true }
  });
  assert.equal(product.categoryName, "护肤");
  assert.equal(product.categoryDisabled, false);
});

test("admin center visibility remains tied to the server-derived admin result", () => {
  const logic = read("miniprogram/pages/mine/index.js");
  const view = read("miniprogram/pages/mine/index.wxml");
  assert.match(logic, /adminService\.getAdminStatus\(\)/);
  assert.match(logic, /isAdmin:\s*results\[1\]\.status === "fulfilled" && results\[1\]\.value\.isAdmin === true/);
  assert.match(view, /wx:if="\{\{isAdmin\}\}" class="admin-card"/);
});

test("admin product APIs still enforce server-side administrator authorization", () => {
  const api = read("cloudfunctions/adminProductApi/index.js");
  const identity = read("cloudfunctions/adminProductApi/adminIdentity.js");
  assert.match(api, /async function assertAdmin\(context\)/);
  assert.match(api, /await assertAdmin\(context\)/);
  assert.match(identity, /adminOpenids/);
  assert.match(identity, /adminUids/);
});

(async () => {
  let passed = 0;
  for (const item of tests) {
    try {
      await item.fn();
      passed += 1;
      console.log(`PASS ${item.name}`);
    } catch (error) {
      console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`);
    }
  }
  console.log(`\nMiniProgram UI fix tests: ${passed}/${tests.length} passed`);
  if (passed !== tests.length) process.exitCode = 1;
})();
