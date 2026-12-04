const assert = require("assert");
const Module = require("module");
let page, checkoutCount = 0, navigation, messages = [];
global.Page = (value) => { page = value; };
global.wx = { navigateTo: (options) => { navigation = options; }, showToast: (options) => messages.push(options.title) };
const checkout = { saveCheckout: () => { checkoutCount++; return {}; } };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) { return name === "../../services/checkout" ? checkout : original.apply(this, arguments); };
  require("../../miniprogram/pages/product-detail/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (values) { Object.assign(this.data, values); };
page.data.product = { _id: "p", stock: 3, isPackage: true, saleUnit: "套" };
page.buyNow(); page.buyNow();
assert.strictEqual(checkoutCount, 1);
assert.strictEqual(page.data.checkoutNavigating, true);
navigation.fail();
assert.strictEqual(page.data.checkoutNavigating, false);
assert(messages.includes("无法打开结算页，请重试"));
page.buyNow();
assert.strictEqual(checkoutCount, 2);
page.hasShown = false;
page.onShow();
assert.strictEqual(page.data.checkoutNavigating, false);
console.log("Product checkout navigation prevents duplicate taps and recovers on failure");
