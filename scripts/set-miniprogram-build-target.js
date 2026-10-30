const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const TARGET_FILE = path.join(ROOT, "miniprogram", "config", "build-target.js");
const ENVIRONMENT_FILE = path.join(ROOT, "miniprogram", "config", "environment.js");
const PREVIEW_FILE = path.join(ROOT, "miniprogram", "config", "ui-preview.js");
const VALID_TARGETS = ["development", "production-review"];
const requestedTarget = String(process.argv[2] || "").trim();

function fail(message) { throw new Error(message); }

if (!VALID_TARGETS.includes(requestedTarget)) {
  console.error(`[miniprogram-build-target] invalid target: ${requestedTarget || "<empty>"}`);
  process.exit(1);
}

const content = [
  "// Keep the checked-in default on development. The review preparation script",
  "// changes only this value and the restore script switches it back immediately.",
  `const BUILD_TARGET = "${requestedTarget}";`,
  "",
  "module.exports = { BUILD_TARGET };",
  ""
].join("\n");
const previousContent = fs.readFileSync(TARGET_FILE, "utf8");

try {
  fs.writeFileSync(TARGET_FILE, content, "utf8");
  delete require.cache[require.resolve(TARGET_FILE)];
  delete require.cache[require.resolve(ENVIRONMENT_FILE)];
  delete require.cache[require.resolve(PREVIEW_FILE)];
  const targets = require(path.join(ROOT, "miniprogram", "config", "environment-targets.js"));
  const environment = require(ENVIRONMENT_FILE);
  const preview = require(PREVIEW_FILE);

  if (targets.TEST_CLOUDBASE_ENV_ID !== "zhenyan-test-d2grtc0azb3718b06") fail("unexpected TEST CloudBase environment");
  if (targets.PRODUCTION_CLOUDBASE_ENV_ID !== "cloud1-d0gg4j781065160fc") fail("unexpected production CloudBase environment");
  if (environment.BUILD_TARGET !== requestedTarget) fail("written target was not loaded");

  const versions = ["develop", "trial", "release", "review-runtime-unknown"];
  const resolved = versions.map((envVersion) => environment.resolveCloudEnvironment(envVersion));
  if (requestedTarget === "production-review") {
    if (resolved.some((item) => !item.valid || item.envId !== targets.PRODUCTION_CLOUDBASE_ENV_ID || item.environmentName !== "production")) {
      fail("review build has a path that does not resolve to production");
    }
    if (preview.isUiPreviewAllowed("develop", true)) fail("review build still allows development preview data");
    console.log("============================================================");
    console.log("WECHAT REVIEW BUILD -> PRODUCTION");
    console.log(`CloudBase: ${targets.PRODUCTION_CLOUDBASE_ENV_ID}`);
    console.log("UI preview fixtures: DISABLED");
    console.log("After upload run: npm run miniprogram:restore-development");
    console.log("============================================================");
  } else {
    const develop = environment.resolveCloudEnvironment("develop");
    const trial = environment.resolveCloudEnvironment("trial");
    const release = environment.resolveCloudEnvironment("release");
    if (!develop.valid || develop.envId !== targets.TEST_CLOUDBASE_ENV_ID || develop.environmentName !== "test") fail("development build does not resolve develop to TEST");
    if ([trial, release].some((item) => !item.valid || item.envId !== targets.PRODUCTION_CLOUDBASE_ENV_ID)) fail("development build does not keep trial/release on production");
    console.log("MINIPROGRAM DEVELOPMENT BUILD -> develop uses TEST");
    console.log(`CloudBase: ${targets.TEST_CLOUDBASE_ENV_ID}`);
  }
} catch (error) {
  fs.writeFileSync(TARGET_FILE, previousContent, "utf8");
  console.error(`[miniprogram-build-target] ${error.message || error}`);
  process.exitCode = 1;
}
