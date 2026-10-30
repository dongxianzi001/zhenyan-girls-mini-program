const assert = require("assert");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const environment = require(path.join(ROOT, "miniprogram", "config", "environment.js"));
const targets = require(path.join(ROOT, "miniprogram", "config", "environment-targets.js"));
const preview = require(path.join(ROOT, "miniprogram", "config", "ui-preview.js"));
const tests = [];
const test = (name, run) => tests.push({ name, run });

const TEST_ENV = "zhenyan-test-d2grtc0azb3718b06";
const PROD_ENV = "cloud1-d0gg4j781065160fc";

function expectEnvironment(buildTarget, envVersion, expectedName, expectedId) {
  const value = environment.resolveCloudEnvironment(envVersion, undefined, buildTarget);
  assert.equal(value.valid, true);
  assert.equal(value.buildTarget, buildTarget);
  assert.equal(value.environmentName, expectedName);
  assert.equal(value.envId, expectedId);
}

test("environment target constants remain exact", () => {
  assert.equal(targets.TEST_CLOUDBASE_ENV_ID, TEST_ENV);
  assert.equal(targets.PRODUCTION_CLOUDBASE_ENV_ID, PROD_ENV);
});
test("checked-in build target defaults to development", () => assert.equal(environment.BUILD_TARGET, "development"));
test("development + develop resolves TEST", () => expectEnvironment("development", "develop", "test", TEST_ENV));
test("development + trial resolves production", () => expectEnvironment("development", "trial", "production", PROD_ENV));
test("development + release resolves production", () => expectEnvironment("development", "release", "production", PROD_ENV));
test("production-review + develop resolves production", () => expectEnvironment("production-review", "develop", "production", PROD_ENV));
test("production-review + trial resolves production", () => expectEnvironment("production-review", "trial", "production", PROD_ENV));
test("production-review + release resolves production", () => expectEnvironment("production-review", "release", "production", PROD_ENV));
test("production-review does not depend on an undocumented envVersion", () => expectEnvironment("production-review", "unexpected-review-value", "production", PROD_ENV));
test("illegal build target fails closed", () => {
  const value = environment.resolveCloudEnvironment("release", undefined, "invalid-target");
  assert.equal(value.valid, false);
  assert.equal(value.envId, "");
  assert.equal(value.errorCode, "MINIPROGRAM_BUILD_TARGET_INVALID");
});
test("production-review disables UI preview even when envVersion is develop", () => {
  assert.equal(preview.isUiPreviewAllowed("develop", true, "production-review"), false);
  assert.equal(preview.isUiPreviewAllowed("develop", true, "development"), true);
});

let passed = 0;
for (const item of tests) {
  try {
    item.run();
    passed += 1;
    console.log(`PASS ${item.name}`);
  } catch (error) {
    console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`);
  }
}
console.log(`\nMiniProgram build target tests: ${passed}/${tests.length} passed`);
if (passed !== tests.length) process.exitCode = 1;
