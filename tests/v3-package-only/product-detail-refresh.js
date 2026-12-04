const assert = require("assert");
const Module = require("module");
let page;
const requests = [], images = [];
global.Page = (value) => { page = value; };
global.wx = { setNavigationBarTitle() {}, cloud: { getTempFileURL: () => new Promise((resolve) => images.push(resolve)) } };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/product") return { getProductDetail: () => new Promise((resolve, reject) => requests.push({ resolve, reject })) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/product-detail/index");
} finally { Module.prototype.require = original; }
page.setData = (values) => Object.assign(page.data, values);
page.productId = "p";
const product = (price, stock, image) => ({ _id: "p", name: "套餐", isPackage: true, stock, priceDisplay: price, coverImage: image });

(async () => {
  const old = page.loadProduct();
  page.onShow();
  page.onShow();
  assert.strictEqual(requests.length, 2);
  requests[1].resolve(product("500.00", 0, "cloud://new"));
  await new Promise(setImmediate);
  requests[0].resolve(product("450.00", 10, "cloud://old"));
  await old;
  assert.strictEqual(page.data.product.priceDisplay, "500.00");
  assert.strictEqual(page.data.canPurchase, false);
  const next = page.loadProduct();
  requests[2].resolve(product("550.00", 3, "cloud://latest"));
  await next;
  images[1]({ fileList: [{ status: 0, tempFileURL: "latest" }] });
  await new Promise(setImmediate);
  images[0]({ fileList: [{ status: 0, tempFileURL: "old" }] });
  await new Promise(setImmediate);
  assert.strictEqual(page.shareImageUrl, "latest");
  assert.strictEqual(page.data.canPurchase, true);
  console.log("Product detail refreshes on return and ignores stale results");
})().catch((error) => { console.error(error); process.exitCode = 1; });
