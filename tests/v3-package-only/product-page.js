const assert = require("assert");
const Module = require("module");
let page, saved, navigation;
global.Page = (value) => { page = value; };
global.wx = { navigateTo: (value) => { navigation = value.url; }, showToast() {} };
const checkout = { saveCheckout: (mode, items) => { saved = { mode, items }; return true; } };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) { if (name === "../../services/checkout") return checkout; return original.apply(this, arguments); };
  require("../../miniprogram/pages/product-detail/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (values) { Object.assign(this.data, values); };
page.data.product = { _id: "mask", isPackage: true, stock: 4, minPurchaseQuantity: 1, saleUnit: "套" };
page.data.quantity = 1;
page.increaseQuantity();
assert.strictEqual(page.data.quantity, 2);
page.buyNow();
assert.deepStrictEqual(saved, { mode: "buyNow", items: [{ productId: "mask", quantity: 2 }] });
assert.strictEqual(navigation, "/pages/order-confirm/index?mode=buyNow");
page.decreaseQuantity();
assert.strictEqual(page.data.quantity, 1);
console.log("V3 package quantity page tests passed");
