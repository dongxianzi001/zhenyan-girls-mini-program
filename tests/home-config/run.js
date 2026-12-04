const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { DEFAULT_HOME_CONFIG, normalizeHomeConfig } = require("../../cloudfunctions/shared/home-config");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("default configuration remains usable without a database document", () => {
  const config = normalizeHomeConfig();
  assert.equal(config.hero.title, DEFAULT_HOME_CONFIG.hero.title);
  assert.equal(config.hero.bannerType, "image");
  assert.equal(config.quickEntries.length, 4);
  assert.equal(config.brandServices.length, 3);
});

test("quick entries preserve enabled state and reject unknown or duplicate types", () => {
  const config = normalizeHomeConfig({ quickEntries: [
    { type: "orders", title: "订单中心", enabled: false },
    { type: "orders", title: "duplicate", enabled: true },
    { type: "unknown", title: "ignored", enabled: true }
  ] });
  assert.deepEqual(config.quickEntries, [{ type: "orders", title: "订单中心", icon: "", enabled: false }]);
});

test("featured packages are de-duplicated and sorted by configured sort", () => {
  const config = normalizeHomeConfig({ featuredPackages: [
    { productId: "package-b", sort: 2 },
    { productId: "package-a", sort: 1 },
    { productId: "package-b", sort: 0 }
  ] });
  assert.deepEqual(config.featuredPackages.map((item) => item.productId), ["package-a", "package-b"]);
});

test("public home API falls back to default configuration", () => {
  const api = read("cloudfunctions/homeConfigApi/index.js");
  assert.match(api, /homeConfigApi fallback/);
  assert.match(api, /return normalizeHomeConfig\(\);/);
});

test("admin API requires admin identity for both read and update", () => {
  const api = read("cloudfunctions/adminHomeConfigApi/index.js");
  assert.match(api, /async function getHomeConfig\(context\)\s*\{\s*await assertAdmin\(context\)/);
  assert.match(api, /async function updateHomeConfig\(params, context\)\s*\{\s*const identity = await assertAdmin\(context\)/);
});

test("admin configuration reads safely before the optional collection exists", () => {
  const api = read("cloudfunctions/adminHomeConfigApi/index.js");
  assert.match(api, /function isMissingCollection/);
  assert.match(api, /if \(isMissingCollection\(error\)\) return null/);
  assert.match(api, /async function ensureHomeConfigCollection/);
  assert.match(api, /db\.createCollection\(HOME_CONFIGS\)/);
});

test("banner defaults to pure image mode and only template mode renders overlay copy", () => {
  const api = read("cloudfunctions/shared/home-config.js");
  const page = read("admin-web/src/views/HomeConfigPage.vue");
  const home = read("miniprogram/pages/home/index.wxml");
  assert.match(api, /bannerType: "image"/);
  assert.match(api, /hero\.bannerType === "template" \? "template" : "image"/);
  assert.match(page, /v-model="form\.hero\.bannerType"/);
  assert.match(home, /wx:if="\{\{homeConfig\.hero\.bannerType === 'template'\}\}"/);
});

test("save failures retain cloud-function error details for operators and logs", () => {
  const page = read("admin-web/src/views/HomeConfigPage.vue");
  const api = read("cloudfunctions/adminHomeConfigApi/index.js");
  assert.match(page, /console\.error\("\[home-config\] save failed"/);
  assert.match(page, /ElMessage\.error\(error && error\.message/);
  assert.match(api, /HOME_CONFIG_OPERATION_FAILED/);
  assert.match(api, /\[admin-home-config\] operation failed/);
});

test("admin API only accepts PACKAGE products for featured packages", () => {
  const api = read("cloudfunctions/adminHomeConfigApi/index.js");
  assert.match(api, /ensureFeaturedPackagesArePackages/);
  assert.match(api, /productType \|\| ""\)\.toUpperCase\(\) !== "PACKAGE"/);
});

test("homepage loads the configuration service and uses featured package ordering", () => {
  const page = read("miniprogram/pages/home/index.js");
  assert.match(page, /require\("\.\.\/\.\.\/services\/home-config"\)/);
  assert.match(page, /homeConfigService\.getHomeConfig/);
  assert.match(page, /selectFeaturedPackages\(plans\.list, homeConfig\.featuredPackages\)/);
});

test("homepage renders operational hero, entries and services from configuration", () => {
  const view = read("miniprogram/pages/home/index.wxml");
  ["homeConfig.hero.title", "homeConfig.brandServices"].forEach((token) => assert.ok(view.includes(token)));
  assert.match(read("miniprogram/pages/home/index.js"), /homeConfig\.quickEntries/);
});

test("admin route, operation menu and cloud-function hero upload are available", () => {
  assert.match(read("admin-web/src/router/index.js"), /path: "home-config"/);
  const layout = read("admin-web/src/layouts/AdminLayout.vue");
  assert.match(layout, /index="\/home-config"/);
  assert.match(layout, /首页运营/);
  const page = read("admin-web/src/views/HomeConfigPage.vue");
  assert.match(page, /getHomeConfig\(\)/);
  assert.match(page, /saveHomeConfig\(config, formal \? configurationRevision\.value : undefined\)/);
  assert.match(page, /uploadHomeHero\(arrayBufferToBase64/);
  assert.doesNotMatch(page, /cloudApp\.uploadFile/);
  const api = read("cloudfunctions/adminHomeConfigApi/index.js");
  assert.match(api, /async function uploadHomeHero\(params, context, formal = false\)/);
  assert.match(api, /await assertAdmin\(context\)/);
  assert.match(api, /cloud\.uploadFile\(\{ cloudPath, fileContent: image\.fileContent \}\)/);
});

test("hero upload only accepts supported image files and maps technical errors", () => {
  const page = read("admin-web/src/views/HomeConfigPage.vue");
  assert.match(page, /accept="image\/jpeg,image\/png"/);
  assert.match(page, /5 \* 1024 \* 1024/);
  assert.match(page, /function getUploadErrorMessage/);
  assert.match(page, /图片上传失败/);
  assert.match(page, /console\.error\("\[home-config\] hero upload failed"/);
  assert.match(read("cloudfunctions/adminHomeConfigApi/index.js"), /MAX_HERO_IMAGE_SIZE/);
});

test("quick entry labels remain fixed while operations can change visibility and order", () => {
  const page = read("admin-web/src/views/HomeConfigPage.vue");
  const sectionMatch = page.match(/<span class="section-kicker">QUICK ACCESS<\/span>[\s\S]*?<\/section>/);
  assert.ok(sectionMatch);
  const quickEntrySection = sectionMatch[0];
  assert.match(page, /visibleQuickEntries/);
  assert.match(page, /moveItem\(form\.quickEntries/);
  assert.doesNotMatch(quickEntrySection, /v-model="item\.title"/);
});

test("admin page provides package-only selection and an operational mobile preview", () => {
  const page = read("admin-web/src/views/HomeConfigPage.vue");
  assert.match(page, /productType: "PACKAGE"/);
  assert.match(page, /featuredPreviewPackages/);
  assert.match(page, /phone-shell/);
  assert.match(page, /首页主推方案/);
  assert.match(page, /class="package-option"/);
  assert.match(page, /draggable="true"/);
});

let passed = 0;
for (const item of tests) {
  try { item.fn(); passed += 1; console.log(`PASS ${item.name}`); }
  catch (error) { console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`); }
}
console.log(`\nHome config tests: ${passed}/${tests.length} passed`);
if (passed !== tests.length) process.exitCode = 1;
