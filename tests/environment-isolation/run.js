const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const miniEnvironment = require(path.join(ROOT, "miniprogram", "config", "environment"));
const preview = require(path.join(ROOT, "miniprogram", "config", "ui-preview"));
const adminPolicy = require(path.join(ROOT, "admin-web", "src", "config", "environment-policy.cjs"));

let passed = 0;
function test(name, run) { run(); passed += 1; console.log(`PASS ${name}`); }
function source(file) { return fs.readFileSync(path.join(ROOT, file), "utf8"); }
function filesUnder(directory) {
  const result = [];
  function walk(current) {
    fs.readdirSync(current, { withFileTypes: true }).forEach((entry) => {
    if (["node_modules", "dist", "dist-production", "deployment-backups", ".git"].includes(entry.name) || entry.name.startsWith("release-audit-")) return;
      const target = path.join(current, entry.name);
      if (entry.isDirectory()) walk(target); else result.push(target);
    });
  }
  walk(path.join(ROOT, directory));
  return result;
}
function isTextFile(file) {
  const name = path.basename(file);
  return name.startsWith(".env") || [".js", ".cjs", ".json", ".vue", ".wxml", ".wxss", ".css", ".sh"].includes(path.extname(file));
}

test("1 develop with configured test env uses test env", () => {
  const value = miniEnvironment.resolveCloudEnvironment("develop", "test-env-001");
  assert.deepStrictEqual([value.valid, value.environmentName, value.envId], [true, "test", "test-env-001"]);
});
test("2 develop without test env fails explicitly", () => {
  const value = miniEnvironment.resolveCloudEnvironment("develop", "");
  assert.equal(value.valid, false); assert.equal(value.errorCode, "TEST_CLOUDBASE_ENV_ID_NOT_CONFIGURED"); assert.equal(value.envId, "");
});
test("3 develop never falls back to production", () => {
  const value = miniEnvironment.resolveCloudEnvironment("develop", miniEnvironment.PRODUCTION_CLOUDBASE_ENV_ID);
  assert.equal(value.valid, false); assert.notEqual(value.envId, miniEnvironment.PRODUCTION_CLOUDBASE_ENV_ID);
});
test("4 trial is locked to production", () => {
  const value = miniEnvironment.resolveCloudEnvironment("trial", "test-env-001");
  assert.equal(value.envId, miniEnvironment.PRODUCTION_CLOUDBASE_ENV_ID); assert.equal(value.environmentName, "production");
});
test("5 release is locked to production", () => {
  const value = miniEnvironment.resolveCloudEnvironment("release", "test-env-001");
  assert.equal(value.envId, miniEnvironment.PRODUCTION_CLOUDBASE_ENV_ID); assert.equal(value.environmentName, "production");
});
test("6 trial cannot enable UI preview", () => assert.equal(preview.isUiPreviewAllowed("trial", true), false));
test("7 release cannot enable UI preview", () => assert.equal(preview.isUiPreviewAllowed("release", true), false));
test("8 admin development without test env refuses connection", () => {
  const value = adminPolicy.resolveAdminEnvironment({ appEnv: "test", configuredEnvId: "" });
  assert.equal(value.valid, false); assert.equal(value.errorCode, adminPolicy.TEST_ENV_ERROR); assert.equal(value.envId, "");
});
test("8a admin development uses the configured TEST env", () => {
  const value = adminPolicy.resolveAdminEnvironment({ appEnv: "test", configuredEnvId: "zhenyan-test-d2grtc0azb3718b06" });
  assert.equal(value.valid, true); assert.equal(value.environmentName, "test"); assert.equal(value.envId, "zhenyan-test-d2grtc0azb3718b06");
});
test("8b admin development never falls back to production", () => {
  const value = adminPolicy.resolveAdminEnvironment({ appEnv: "test", configuredEnvId: adminPolicy.PRODUCTION_CLOUDBASE_ENV_ID });
  assert.equal(value.valid, false); assert.equal(value.envId, ""); assert.equal(value.errorCode, adminPolicy.TEST_ENV_ERROR);
});
test("9 admin production always uses production env", () => {
  const value = adminPolicy.resolveAdminEnvironment({ appEnv: "production", configuredEnvId: "test-env-001" });
  assert.equal(value.valid, true); assert.equal(value.envId, adminPolicy.PRODUCTION_CLOUDBASE_ENV_ID);
});
test("10 admin production mode renders an explicit badge", () => {
  const layout = source("admin-web/src/layouts/AdminLayout.vue"); const style = source("admin-web/src/style.css");
  assert.match(layout, /adminEnvironment\.label/); assert.match(style, /environment-badge--production/);
});
test("11 cloud functions do not hardcode production env", () => {
  const files = filesUnder("cloudfunctions").filter((file) => file.endsWith(".js"));
  const testInitializerGuard = path.normalize("cloudfunctions/initTestEnvironment/lib/constants.js");
  files.forEach((file) => {
    const relative = path.normalize(path.relative(ROOT, file));
    const code = fs.readFileSync(file, "utf8");
    if (relative === testInitializerGuard) {
      assert(code.includes("PRODUCTION_ENVIRONMENT_FORBIDDEN"), relative);
      assert(code.includes(miniEnvironment.PRODUCTION_CLOUDBASE_ENV_ID), relative);
      return;
    }
    assert.ok(!code.includes(miniEnvironment.PRODUCTION_CLOUDBASE_ENV_ID), relative);
  });
  files.filter((file) => /cloud\.init\s*\(/.test(fs.readFileSync(file, "utf8"))).forEach((file) => assert.match(fs.readFileSync(file, "utf8"), /DYNAMIC_CURRENT_ENV/));
});
test("12 resolving test env cannot mutate production target", () => {
  const before = miniEnvironment.PRODUCTION_CLOUDBASE_ENV_ID;
  assert.equal(miniEnvironment.resolveCloudEnvironment("develop", "isolated-test").envId, "isolated-test");
  assert.equal(miniEnvironment.PRODUCTION_CLOUDBASE_ENV_ID, before);
});
test("13 upload paths use the selected CloudBase instance", () => {
  const helper = source("miniprogram/utils/cloud.js");
  assert.match(helper, /assertCloudReady/); assert.match(helper, /wx\.cloud\.uploadFile/);
  ["payment", "profile", "admin-product-edit"].forEach((page) => assert.match(source(`miniprogram/pages/${page}/index.js`), /cloud\.uploadFile/));
  filesUnder("cloudfunctions").filter((file) => file.endsWith(".js")).forEach((file) => assert.ok(!fs.readFileSync(file, "utf8").includes("cloud://"), path.relative(ROOT, file)));
});
test("14 production env id appears only in centralized allowed configuration", () => {
  const allowed = new Set([
    path.normalize("miniprogram/config/environment-targets.js"),
    path.normalize("admin-web/src/config/environment-policy.cjs"),
    path.normalize("admin-web/src/config/environment-policy.js"),
    path.normalize("admin-web/.env.production"),
    path.normalize("cloudfunctions/initTestEnvironment/lib/constants.js"),
    path.normalize("scripts/deploy-test-cloudfunctions.js"),
    path.normalize("scripts/set-miniprogram-build-target.js"),
    path.normalize("tests/miniprogram-build-target/run.js")
  ]);
  const hits = filesUnder(".")
    .filter(isTextFile)
    .filter((file) => path.normalize(path.relative(ROOT, file)) !== path.normalize("admin-web/.env.production.local"))
    .filter((file) => fs.readFileSync(file, "utf8").includes(miniEnvironment.PRODUCTION_CLOUDBASE_ENV_ID))
    .map((file) => path.normalize(path.relative(ROOT, file)));
  assert.deepStrictEqual(hits.sort(), Array.from(allowed).sort());
});
test("15 admin commands separate test and production local access", () => {
  const scripts = JSON.parse(source("admin-web/package.json")).scripts;
  assert.equal(scripts.dev, "vite --mode development"); assert.equal(scripts["dev:prod"], "vite --mode production");
});
test("16 all mini program business services use the fail-closed cloud guard", () => {
  const services = filesUnder("miniprogram/services").filter((file) => file.endsWith(".js") && fs.readFileSync(file, "utf8").includes("callFunction"));
  services.forEach((file) => { const code = fs.readFileSync(file, "utf8"); assert.doesNotMatch(code, /wx\.cloud\.callFunction/); assert.match(code, /cloud\.callFunction/); });
});
test("17 admin browser environment modules use ESM and never import CommonJS", () => {
  const browserConfig = source("admin-web/src/config/environment.js");
  const esmPolicy = source("admin-web/src/config/environment-policy.js");
  assert.match(browserConfig, /from ["']\.\/environment-policy\.js["']/);
  assert.doesNotMatch(browserConfig, /\.cjs/);
  assert.match(esmPolicy, /export const PRODUCTION_CLOUDBASE_ENV_ID/);
  assert.match(esmPolicy, /export function resolveAdminEnvironment/);
  filesUnder("admin-web/src").filter((file) => /\.(?:js|vue)$/.test(file)).forEach((file) => {
    const code = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(code, /(?:from\s+|import\s*\()["'][^"']+\.cjs["']/, path.relative(ROOT, file));
    assert.doesNotMatch(code, /\brequire\s*\(|\bmodule\.exports\b|\bexports\./, path.relative(ROOT, file));
  });
});
test("18 admin production rejects a missing publishable key", () => {
  assert.throws(() => adminPolicy.assertAdminProductionConfig({
    mode: "production", appEnv: "production", configuredEnvId: adminPolicy.PRODUCTION_CLOUDBASE_ENV_ID, publishableKey: ""
  }), (error) => error.code === adminPolicy.PRODUCTION_KEY_ERROR);
});
test("19 admin production rejects a TEST environment id", () => {
  assert.throws(() => adminPolicy.assertAdminProductionConfig({
    mode: "production", appEnv: "production", configuredEnvId: "zhenyan-test-d2grtc0azb3718b06", publishableKey: "build-validation-only"
  }), (error) => error.code === adminPolicy.PRODUCTION_ENV_ID_ERROR);
});
test("20 admin production requires an explicit production app environment", () => {
  assert.throws(() => adminPolicy.assertAdminProductionConfig({
    mode: "production", appEnv: "test", configuredEnvId: adminPolicy.PRODUCTION_CLOUDBASE_ENV_ID, publishableKey: "build-validation-only"
  }), (error) => error.code === adminPolicy.PRODUCTION_APP_ENV_ERROR);
});
test("21 admin production accepts explicit production configuration", () => {
  assert.equal(adminPolicy.assertAdminProductionConfig({
    mode: "production", appEnv: "production", configuredEnvId: adminPolicy.PRODUCTION_CLOUDBASE_ENV_ID, publishableKey: "build-validation-only"
  }), true);
});
test("22 admin development does not consume production configuration", () => {
  assert.equal(adminPolicy.assertAdminProductionConfig({
    mode: "development", appEnv: "test", configuredEnvId: "zhenyan-test-d2grtc0azb3718b06", publishableKey: "test-build-validation-only"
  }), true);
  const viteConfig = source("admin-web/vite.config.js");
  assert.match(viteConfig, /loadEnv\(mode, root, 'VITE_'\)/);
  assert.match(viteConfig, /assertAdminProductionConfig/);
  const runtimeConfig = source("admin-web/src/config/environment.js");
  const cloudApp = source("admin-web/src/cloudbase/app.js");
  assert.match(runtimeConfig, /assertAdminProductionConfig\(runtimeConfig\)/);
  assert.match(runtimeConfig, /VITE_CLOUDBASE_PUBLISHABLE_KEY/);
  assert.match(cloudApp, /adminPublishableKey/);
  assert.doesNotMatch(cloudApp, /VITE_CLOUDBASE_PUBLISHABLE_KEY/);
});
test("23 admin development rejects production environment overrides", () => {
  assert.throws(() => adminPolicy.assertAdminProductionConfig({
    mode: "development", appEnv: "production", configuredEnvId: adminPolicy.PRODUCTION_CLOUDBASE_ENV_ID, publishableKey: "build-validation-only"
  }), (error) => error.code === adminPolicy.DEVELOPMENT_PRODUCTION_ENV_ERROR);
  assert.throws(() => adminPolicy.assertAdminProductionConfig({
    mode: "development", appEnv: "test", configuredEnvId: adminPolicy.PRODUCTION_CLOUDBASE_ENV_ID, publishableKey: "build-validation-only"
  }), (error) => error.code === adminPolicy.DEVELOPMENT_PRODUCTION_ENV_ERROR);
});
test("24 admin production build excludes the test-tools route", () => {
  const router = source("admin-web/src/router/index.js");
  const layout = source("admin-web/src/layouts/AdminLayout.vue");
  const viteConfig = source("admin-web/vite.config.js");
  const developmentEntry = source("admin-web/src/config/test-tools-entry.development.js");
  const service = source("admin-web/src/services/test-tools.js");
  assert.match(viteConfig, /virtual:test-tools-entry/);
  assert.match(viteConfig, /mode === 'production'/);
  assert.match(viteConfig, /test-tools-entry\.development\.js/);
  assert.match(viteConfig, /export const testToolRoutes = \[\]; export const testToolsMenuItem = null/);
  assert.match(router, /from "virtual:test-tools-entry"/);
  assert.match(router, /\.\.\.testToolRoutes/);
  assert.match(layout, /from "virtual:test-tools-entry"/);
  assert.doesNotMatch(layout, /settings\/test-tools/);
  assert.match(developmentEntry, /isTestToolsEnvironment\(adminEnvironment\)/);
  assert.match(developmentEntry, /TestToolsPage\.vue/);
  assert.match(service, /assertTestToolsEnvironment\(\)/);
  assert.match(service, /callCloudFunction\("initTestEnvironment"/);
});
test("25 formal mini program does not expose the development payment action", () => {
  const service = source("miniprogram/services/admin.js");
  const page = source("miniprogram/pages/admin-order-detail/index.js");
  const template = source("miniprogram/pages/admin-order-detail/index.wxml");
  [service, page, template].forEach((code) => {
    assert.doesNotMatch(code, /markPaidForDev|allowDevPaymentSimulation|模拟支付成功/);
  });
});
test("26 admin production artifacts use an isolated clean output directory", () => {
  const viteConfig = source("admin-web/vite.config.js");
  const ignore = source("admin-web/.gitignore");
  assert.match(viteConfig, /base: mode === 'production' \? '\/cloud-admin\/' : '\/'/);
  const router = source("admin-web/src/router/index.js");
  assert.match(router, /createWebHistory\(import\.meta\.env\.BASE_URL\)/);
  assert.match(viteConfig, /mode === 'production' \? \{ outDir: 'dist-production', emptyOutDir: true \}/);
  assert.match(ignore, /^dist-production\/$/m);
});
console.log(`Environment isolation tests: ${passed}/${passed} PASS`);
