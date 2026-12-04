const assert = require("assert");
const Module = require("module");
let page, expire, resolveFirst, calls = 0;
const productService = { getProductDetail: () => ++calls === 1
  ? new Promise((resolve) => { resolveFirst = resolve; })
  : Promise.resolve({ name: "最新商品", stock: 3 }) };
global.Page = (value) => { page = value; };
global.wx = { setNavigationBarTitle() {} };
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    return name === "../../services/product" ? productService : originalRequire.apply(this, arguments);
  };
  require("../../miniprogram/pages/product-detail/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (data) { Object.assign(this.data, data); };
page.productId = "sample";

(async () => {
  const originalTimeout = global.setTimeout;
  global.setTimeout = (fn) => { expire = fn; return 0; };
  try {
    const first = page.loadProduct();
    expire();
    await first;
    assert.strictEqual(page.data.status, "error");
    await page.loadProduct();
    assert.strictEqual(page.data.status, "success");
    assert.strictEqual(page.data.product.name, "最新商品");
    resolveFirst({ name: "旧商品", stock: 3 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(page.data.product.name, "最新商品");
  } finally { global.setTimeout = originalTimeout; }
  console.log("Product detail timeout and retry passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
