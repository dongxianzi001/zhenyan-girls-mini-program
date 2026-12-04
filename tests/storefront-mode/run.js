const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { OFFICIAL_PACKAGES, SALES_STATUSES, buildSharePath } = require("../../cloudfunctions/shared/product-model");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const principal = OFFICIAL_PACKAGES.find((item) => item.packageCode === "PRINCIPAL");
const partner = OFFICIAL_PACKAGES.find((item) => item.packageCode === "PARTNER");

test("brand navigation exposes the real cart tab", () => {
  const app = JSON.parse(read("miniprogram/app.json"));
  assert.equal(app.tabBar.custom, true);
  assert.deepEqual(app.tabBar.list.map((item) => item.pagePath), ["pages/home/index", "pages/category/index", "pages/cart/index", "pages/mine/index"]);
  assert.ok(app.pages.includes("pages/cart/index"));
});
test("homepage requests PACKAGE products", () => assert.match(read("miniprogram/pages/home/index.js"), /productType:\s*"PACKAGE"/));
test("official principal package is available", () => { assert.equal(principal.priceFen, 995000); assert.ok(principal.name); });
test("official partner package is available", () => { assert.equal(partner.priceFen, 1990000); assert.ok(partner.name); });
test("PACKAGE products remain blocked from cart", () => assert.match(read("miniprogram/services/cart.js"), /PACKAGE_CART_NOT_ALLOWED/));
test("SINGLE cart support remains in place", () => assert.match(read("miniprogram/services/cart.js"), /cart\.push\(item\)/));
test("cart empty state still has a real mall route", () => {
  assert.match(read("miniprogram/pages/cart/index.js"), /wx\.switchTab\(\{ url: "\/pages\/category\/index" \}\)/);
});
test("mall categories remain API driven", () => assert.match(read("miniprogram/pages/category/index.js"), /productService\.getCategories\(\)/));
test("homepage keeps plans as a secondary page instead of a tab", () => {
  const home = read("miniprogram/pages/home/index.js");
  assert.match(home, /openPlans\(\)/);
  assert.match(home, /wx\.navigateTo\(\{ url: "\/pages\/plans\/index" \}\)/);
});
test("all tab pages synchronize their active state", () => ["home", "category", "cart", "mine"].forEach((name) => assert.match(read(`miniprogram/pages/${name}/index.js`), /setSelected\("\/pages\//)));
test("homepage promotion and order entries come from operational configuration", () => {
  const home = read("miniprogram/pages/home/index.js");
  assert.match(home, /homeConfig\.quickEntries/);
  assert.match(read("miniprogram/pages/home/index.wxml"), /wx:for="\{\{quickEntries\}\}"/);
  assert.match(read("miniprogram/services/home-config.js"), /方案商城/);
  assert.match(read("miniprogram/services/home-config.js"), /我的订单/);
});
test("package detail excludes the cart action", () => assert.match(read("miniprogram/pages/product-detail/index.wxml"), /wx:if="\{\{!product\.isPackage\}\}"/));
test("package detail still offers direct purchase", () => assert.match(read("miniprogram/pages/product-detail/index.js"), /buyNow/));
test("product detail supports WeChat sharing", () => {
  assert.match(read("miniprogram/pages/product-detail/index.wxml"), /open-type="share"/);
  assert.ok(!Object.prototype.hasOwnProperty.call(JSON.parse(read("miniprogram/pages/product-detail/index.json")), "enableShareAppMessage"));
  assert.match(read("miniprogram/pages/product-detail/index.js"), /onShareAppMessage\s*\(/);
});
test("share path includes product id", () => assert.equal(buildSharePath("product-1"), "/pages/product-detail/index?id=product-1"));
test("share path may carry invite code", () => assert.equal(buildSharePath("product-1", "ABC1234567"), "/pages/product-detail/index?id=product-1&inviteCode=ABC1234567"));
test("referral API protects an already-bound relationship", () => assert.match(read("cloudfunctions/referralApi/index.js"), /REFERRAL_ALREADY_BOUND/));
test("order confirmation shows a package summary once", () => assert.equal((read("miniprogram/pages/order-confirm/index.wxml").match(/item\.packageSummary/g) || []).length, 1));
test("admin center remains conditionally rendered", () => assert.match(read("miniprogram/pages/mine/index.wxml"), /wx:if="\{\{isAdmin\}\}" class="admin-card"/));
test("sales statuses retain their established calculation scope", () => assert.deepEqual(SALES_STATUSES, ["PAID", "SHIPPED", "RECEIVED"]));
test("MIXED capability is still retained in the storefront API", () => assert.match(read("cloudfunctions/productApi/index.js"), /=== "MIXED" \? "MIXED" : "PACKAGE_ONLY"/));
test("homepage feature package ordering is data driven", () => assert.match(read("miniprogram/pages/home/index.js"), /homeConfig\.featuredPackages/));
test("homepage keeps its product detail path data-driven", () => assert.match(read("miniprogram/pages/home/index.js"), /product-detail\/index\?id=/));
test("homepage presents consumer quick entries while retaining operational configuration", () => {
  const home = read("miniprogram/pages/home/index.js");
  assert.match(home, /scheme: "商城"/);
  assert.match(home, /share: "新品推荐"/);
  assert.match(read("miniprogram/pages/home/index.wxml"), /wx:for="\{\{quickEntries\}\}"/);
});

let passed = 0;
for (const item of tests) {
  try { item.fn(); passed += 1; console.log(`PASS ${item.name}`); }
  catch (error) { console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`); }
}
console.log(`\nStorefront mode tests: ${passed}/${tests.length} passed`);
if (passed !== tests.length) process.exitCode = 1;
