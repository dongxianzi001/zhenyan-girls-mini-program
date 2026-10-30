const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("PACKAGE detail keeps cart controls behind the non-package condition", () => {
  const view = read("miniprogram/pages/product-detail/index.wxml");
  assert.match(view, /wx:if="\{\{!product\.isPackage\}\}" class="cart-link"/);
  assert.match(view, /wx:if="\{\{!product\.isPackage\}\}" class="secondary"/);
  assert.match(view, /立即购买方案/);
});

test("PACKAGE detail is presented as a collaboration plan", () => {
  const view = read("miniprogram/pages/product-detail/index.wxml");
  ["BRAND COLLABORATION PLAN", "方案组成", "类产品组合", "总盒数", "购买须知"].forEach((text) => assert.ok(view.includes(text)));
});

test("PACKAGE share uses the product name and a collaboration description", () => {
  const page = read("miniprogram/pages/product-detail/index.js");
  assert.match(page, /title: product\.name/);
  assert.match(page, /product\.isPackage \? "开启美丽事业"/);
  assert.match(page, /inviteCode/);
});

test("mall exposes all, plans and products filters", () => {
  const page = read("miniprogram/pages/category/index.js");
  assert.match(page, /\{ _id: "ALL", name: "全部" \}/);
  assert.match(page, /\{ _id: "PACKAGE", name: "方案" \}/);
  assert.match(page, /\{ _id: "SINGLE", name: "产品" \}/);
  assert.match(page, /selectedId === "PACKAGE" \|\| this\.data\.selectedId === "SINGLE"/);
});

test("mall cards distinguish plan and product labels without a cart button for plans", () => {
  const view = read("miniprogram/pages/category/index.wxml");
  assert.match(view, /item\.isPackage \? '方案' : '产品'/);
  assert.match(view, /item\.isPackage \? '查看方案' : '查看商品'/);
  assert.doesNotMatch(view, /加入购物车/);
});

test("home replaces single-product cards with a single new-product entry", () => {
  const view = read("miniprogram/pages/home/index.wxml");
  assert.match(view, /new-products-entry/);
  assert.doesNotMatch(view, /new-grid/);
});

test("empty cart directs users to the product filter", () => {
  const page = read("miniprogram/pages/cart/index.js");
  const view = read("miniprogram/pages/cart/index.wxml");
  assert.match(page, /setStorageSync\(SELECTED_CATEGORY_KEY, "SINGLE"\)/);
  assert.ok(view.includes("去商城选购产品"));
});

let passed = 0;
for (const item of tests) {
  try { item.fn(); passed += 1; console.log(`PASS ${item.name}`); }
  catch (error) { console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`); }
}
console.log(`\nPlan conversion tests: ${passed}/${tests.length} passed`);
if (passed !== tests.length) process.exitCode = 1;
