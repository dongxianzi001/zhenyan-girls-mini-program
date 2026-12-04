const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const storage = {};
let badge = "";

global.wx = {
  getStorageSync(key) { return storage[key]; },
  setStorageSync(key, value) { storage[key] = value; },
  removeStorageSync(key) { delete storage[key]; },
  setTabBarBadge(options) { badge = options.text; },
  removeTabBarBadge() { badge = ""; }
};

const cart = require("../../miniprogram/services/cart");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const single = (id, quantity) => ({ productId: id, name: `商品${id}`, priceFen: 1000, stock: 20, minPurchaseQuantity: 1, productType: "SINGLE", quantity });
const groupSale = (id, quantity) => ({ productId: id, name: `组合商品${id}`, priceFen: 45000, stock: 100, productType: "SINGLE", saleMode: "package", packageUnit: "组", packageQuantity: 10, minPackageBuy: 1, maxPackageBuy: 100, quantity });

test("local cart merges duplicate product quantities and refreshes badge", () => {
  cart.clearCart();
  cart.addItem(single("A", 2), 2);
  cart.addItem(single("A", 3), 3);
  assert.equal(cart.getCart().length, 1);
  assert.equal(cart.getCart()[0].quantity, 5);
  assert.equal(badge, "5");
});

test("cart supports multiple products, selection and selected-only removal", () => {
  cart.clearCart();
  cart.addItem(single("A", 2), 2);
  cart.addItem(single("B", 3), 3);
  cart.toggleAll(false);
  assert.equal(cart.getSelectedCount(), 0);
  cart.toggleAll(true);
  assert.equal(cart.getSelectedCount(), 5);
  cart.updateQuantity("A", 4);
  assert.equal(cart.getCart().find((item) => item.productId === "A").quantity, 4);
  cart.setItemSelected("B", false);
  assert.equal(cart.getSelectedCount(), 4);
  cart.removeItems(["A"]);
  assert.deepEqual(cart.getCart().map((item) => item.productId), ["B"]);
  assert.equal(badge, "3");
  cart.removeItem("B");
  assert.equal(cart.getCart().length, 0);
  assert.equal(badge, "");
});

test("order completion preserves cart entries changed since submission", () => {
  cart.clearCart();
  cart.addItem(single("A", 2), 2);
  cart.addItem(single("B", 1), 1);
  const snapshot = cart.getCart();
  cart.addItem(single("A", 1), 1);
  cart.addItem(single("C", 1), 1);
  cart.removeUnchangedItems(snapshot, [{ productId: "A", quantity: 2 }, { productId: "B", quantity: 1 }]);
  assert.deepStrictEqual(cart.getCart().map((item) => [item.productId, item.quantity]), [["A", 3], ["C", 1]]);
  assert.equal(badge, "4");
});

test("order completion preserves removed and re-added cart entry", () => {
  cart.clearCart();
  cart.saveCart([Object.assign(single("A", 2), { addedAt: 10 })]);
  const snapshot = cart.getCart();
  cart.saveCart([Object.assign(single("A", 2), { addedAt: 20 })]);
  cart.removeUnchangedItems(snapshot, [{ productId: "A", quantity: 2 }]);
  assert.equal(cart.getCart().length, 1);
});

test("package is rejected from cart", () => {
  assert.throws(() => cart.addItem({ productId: "P", priceFen: 999900, productType: "PACKAGE" }, 1), (error) => error.code === "PACKAGE_CART_NOT_ALLOWED");
});

test("minimum purchase quantity is enforced in local cart mutations", () => {
  assert.throws(() => cart.addItem(Object.assign(single("M", 1), { minPurchaseQuantity: 10 }), 1), (error) => error.code === "MIN_PURCHASE_QUANTITY_NOT_MET");
  cart.clearCart();
  cart.addItem(Object.assign(single("M", 10), { minPurchaseQuantity: 10 }), 10);
  assert.throws(() => cart.updateQuantity("M", 9), (error) => error.code === "MIN_PURCHASE_QUANTITY_NOT_MET");
});

test("group-sale products use group quantity, merge safely and enforce the configured maximum", () => {
  cart.clearCart();
  cart.addItem(groupSale("MASK", 2), 2);
  cart.addItem(groupSale("MASK", 3), 3);
  const item = cart.getCart()[0];
  assert.equal(item.quantity, 5);
  assert.equal(item.packageQuantity, 10);
  assert.equal(cart.getCartSummary().goodsAmountFen, 225000);
  assert.throws(() => cart.updateQuantity("MASK", 101), (error) => error.code === "MAX_PACKAGE_BUY_EXCEEDED");
  assert.throws(() => cart.addItem(Object.assign(groupSale("MASK", 96), { maxPackageBuy: 100 }), 96), (error) => error.code === "MAX_PACKAGE_BUY_EXCEEDED");
});

test("brand bottom tabs expose the working cart for single products", () => {
  const tabs = JSON.parse(read("miniprogram/app.json")).tabBar.list;
  assert.deepEqual(tabs.map((item) => item.pagePath), ["pages/home/index", "pages/category/index", "pages/cart/index", "pages/mine/index"]);
  assert.ok(JSON.parse(read("miniprogram/app.json")).pages.includes("pages/cart/index"));
  assert.match(read("miniprogram/custom-tab-bar/index.js"), /setCartCount/);
  assert.match(read("miniprogram/app.js"), /onShow\(options\) \{\s*cartService\.updateTabBarBadge/);
});

test("detail adds only ordinary products and validates merged quantity", () => {
  const detail = read("miniprogram/pages/product-detail/index.js");
  const view = read("miniprogram/pages/product-detail/index.wxml");
  assert.match(detail, /totalQuantity = \(existing \? existing\.quantity : 0\) \+ this\.data\.quantity/);
  assert.match(detail, /productService\.validateCheckout/);
  assert.match(view, /wx:if="\{\{!product\.isPackage\}\}" class="secondary"/);
});

test("product detail opens the cart as a tab page", () => {
  let detailPage;
  let target;
  const previousPage = global.Page;
  const previousSwitchTab = wx.switchTab;
  global.Page = (definition) => { detailPage = definition; };
  wx.switchTab = (options) => { target = options.url; };
  try {
    require("../../miniprogram/pages/product-detail/index.js");
    detailPage.openCart();
    assert.equal(target, "/pages/cart/index");
    assert.ok(JSON.parse(read("miniprogram/app.json")).tabBar.list.some((item) => `/${item.pagePath}` === target));
  } finally {
    global.Page = previousPage;
    wx.switchTab = previousSwitchTab;
  }
});

test("cart validates latest product state and only selected available items checkout", () => {
  const page = read("miniprogram/pages/cart/index.js");
  assert.match(page, /productService\.validateCart/);
  assert.match(page, /item\.selected && item\.available/);
  assert.match(page, /MIN_PURCHASE_QUANTITY_NOT_MET/);
});

test("empty cart opens the package catalogue without changing stored cart", () => {
  let cartPage, target;
  const previousPage = global.Page, previousSwitchTab = wx.switchTab;
  global.Page = (definition) => { cartPage = definition; };
  wx.switchTab = ({ url }) => { target = url; };
  const before = JSON.stringify(cart.getCart());
  try {
    require("../../miniprogram/pages/cart/index.js");
    cartPage.goShopping();
    assert.equal(target, "/pages/category/index");
    assert.equal(storage.BEAUTY_SELECTED_CATEGORY_V1, "PACKAGE");
    assert.equal(JSON.stringify(cart.getCart()), before);
  } finally { global.Page = previousPage; wx.switchTab = previousSwitchTab; }
});

test("cart presents package recommendations and stays above the tab bar", () => {
  const page = read("miniprogram/pages/cart/index.js");
  const view = read("miniprogram/pages/cart/index.wxml");
  const style = read("miniprogram/pages/cart/index.wxss");
  assert.match(page, /getRecommendedProducts\(\{ productType: "PACKAGE", pageSize: 4 \}\)/);
  assert.match(view, /猜你喜欢/);
  assert.match(view, /盒组合装/);
  assert.match(view, /已选\{\{selectedCount\}\}件/);
  assert.match(style, /bottom:calc\(118rpx \+ env\(safe-area-inset-bottom\)\)/);
});

test("server validates cart status, minimum quantity and authoritative checkout", () => {
  const api = read("cloudfunctions/productApi/index.js");
  const adminApi = read("cloudfunctions/adminProductApi/index.js");
  assert.match(api, /async function validateCart/);
  assert.match(api, /getMinPurchaseQuantity/);
  assert.match(api, /MIN_PURCHASE_QUANTITY_NOT_MET/);
  assert.match(api, /params\.action === "validateCart"/);
  assert.match(adminApi, /normalizeMinPurchaseQuantity/);
  assert.match(api, /MIN_PACKAGE_BUY_NOT_MET/);
  assert.match(api, /actualQuantity/);
  assert.match(adminApi, /normalizeGroupSale/);
});

test("confirmation removes only successful cart checkout products", () => {
  const confirm = read("miniprogram/pages/order-confirm/index.js");
  assert.match(confirm, /this\.checkout\.mode === "cart"/);
  assert.match(confirm, /cartService\.removeUnchangedItems\(cartSnapshot, checkout\.items\)/);
});

test("order API keeps items array and validates through product API", () => {
  const api = read("cloudfunctions/orderApi/index.js");
  assert.match(api, /function normalizeItems\(items\)/);
  assert.match(api, /data: \{ action: "validateCheckout", items,/);
  assert.match(api, /items: toOrderItems\(checkout\.items\)/);
  assert.match(api, /packageQuantity/);
  assert.match(api, /packagePriceFen/);
});

test("combination-sale fields are configurable from the PC product editor", () => {
  const editor = read("admin-web/src/views/ProductEditPage.vue");
  ["saleMode", "packageUnit", "packageQuantity", "minPackageBuy", "maxPackageBuy"].forEach((field) => assert.match(editor, new RegExp(field)));
});

let passed = 0;
for (const item of tests) {
  try { item.fn(); passed += 1; console.log(`PASS ${item.name}`); }
  catch (error) { console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`); }
}
console.log(`\nCart tests: ${passed}/${tests.length} passed`);
if (passed !== tests.length) process.exitCode = 1;
