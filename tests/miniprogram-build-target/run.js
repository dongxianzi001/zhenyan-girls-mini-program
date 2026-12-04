const assert = require("assert");
const fs = require("node:fs");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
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
test("development + trial resolves TEST", () => expectEnvironment("development", "trial", "test", TEST_ENV));
test("release and production-review fail closed", () => {
  for (const [build, version] of [["development", "release"], ["production-review", "develop"],
    ["production-review", "trial"], ["production-review", "release"], ["production-review", "unexpected-review-value"]]) {
    const value = environment.resolveCloudEnvironment(version, undefined, build);
    assert.equal(value.valid, false);
    assert.equal(value.envId, "");
  }
});
test("trial rejects an alternate cloud environment", () => {
  assert.equal(environment.resolveCloudEnvironment("trial", PROD_ENV, "development").valid, false);
  assert.equal(environment.resolveCloudEnvironment("trial", "", "development").valid, false);
});
test("illegal build target fails closed", () => {
  const value = environment.resolveCloudEnvironment("release", undefined, "invalid-target");
  assert.equal(value.valid, false);
  assert.equal(value.envId, "");
  assert.equal(value.errorCode, "MINIPROGRAM_BUILD_TARGET_INVALID");
});
test("formal build routes develop to TEST and trial and release to PROD without overrides", () => {
  expectEnvironment("production-release", "develop", "test", TEST_ENV);
  expectEnvironment("production-release", "release", "production", PROD_ENV);
  expectEnvironment("production-release", "trial", "production", PROD_ENV);
  for (const version of ["", "unknown"]) {
    assert.equal(environment.resolveCloudEnvironment(version, undefined, "production-release").valid, false);
  }
  for (const version of ["develop", "trial", "release"]) {
    for (const override of ["", TEST_ENV, PROD_ENV]) {
      assert.equal(environment.resolveCloudEnvironment(version, override, "production-release").valid, false);
    }
  }
  assert.equal(preview.isUiPreviewAllowed("develop", true, "production-release"), false);
  assert.equal(preview.isUiPreviewAllowed("trial", true, "production-release"), false);
});
test("local packaging requires an exact formal target and restores TEST development", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "zy-mini-target-"));
  const copy = (name) => {
    const destination = path.join(fixture, name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(ROOT, name), destination);
    return destination;
  };
  const target = copy("miniprogram/config/build-target.js");
  copy("miniprogram/config/environment.js");
  copy("miniprogram/config/environment-targets.js");
  const cloudFile = copy("miniprogram/utils/cloud.js");
  const script = copy("scripts/set-miniprogram-build-target.js");
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  const before = fs.readFileSync(target, "utf8");
  assert.equal(run("production-release").status, 1);
  assert.equal(run("production-release", `--env-id=${TEST_ENV}`).status, 1);
  assert.equal(fs.readFileSync(target, "utf8"), before);
  assert.equal(run("production-release", `--env-id=${PROD_ENV}`).status, 0);
  assert.match(fs.readFileSync(target, "utf8"), /BUILD_TARGET = "production-release"/);

  let version = "release";
  const calls = [];
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: version } }),
    cloud: {
      init: ({ env }) => calls.push(["init", env]),
      callFunction: ({ name, data }) => calls.push(["call", name, data]),
      uploadFile: ({ cloudPath }) => calls.push(["upload", cloudPath])
    }
  };
  try {
    const cloud = require(cloudFile);
    await cloud.initCloudOnce({ valid: true, envId: PROD_ENV });
    await cloud.callFunction({ name: "walletApi", data: { action: "getMyWallet", zhenyanClientVersion: 2 } });
    await cloud.uploadFile({ cloudPath: "fixture" });
    await assert.rejects(cloud.callFunction({ name: "walletApi", config: { env: TEST_ENV } }), { code: "CLOUDBASE_ENVIRONMENT_MISMATCH" });
    await assert.rejects(cloud.uploadFile({ config: { env: TEST_ENV } }), { code: "CLOUDBASE_ENVIRONMENT_MISMATCH" });
    version = "trial";
    delete require.cache[cloudFile];
    await assert.rejects(require(cloudFile).initCloudOnce({ valid: true, envId: TEST_ENV }), { code: "CLOUDBASE_ENVIRONMENT_NOT_READY" });
    delete require.cache[cloudFile];
    const trialCloud = require(cloudFile);
    await trialCloud.initCloudOnce({ valid: true, envId: PROD_ENV });
    await trialCloud.callFunction({ name: "walletApi", data: { action: "listBankCards" } });
    await assert.rejects(trialCloud.callFunction({ name: "orderApi", config: { env: TEST_ENV } }), { code: "CLOUDBASE_ENVIRONMENT_MISMATCH" });
    version = "develop";
    await assert.rejects(trialCloud.callFunction({ name: "walletApi" }), { code: "CLOUDBASE_ENVIRONMENT_MISMATCH" });
    delete require.cache[cloudFile];
    const developCloud = require(cloudFile);
    await developCloud.initCloudOnce({ valid: true, envId: TEST_ENV });
    await developCloud.callFunction({ name: "homeConfigApi", data: { action: "getHomeConfig" } });
    await developCloud.uploadFile({ cloudPath: "develop-fixture" });
    await assert.rejects(developCloud.callFunction({ name: "orderApi", config: { env: PROD_ENV } }), { code: "TEST_ONLY_RUNTIME_REQUIRED" });
    await assert.rejects(developCloud.uploadFile({ config: { env: PROD_ENV } }), { code: "TEST_ONLY_RUNTIME_REQUIRED" });
    version = "release";
    await assert.rejects(developCloud.callFunction({ name: "orderApi" }), { code: "CLOUDBASE_ENVIRONMENT_MISMATCH" });
    assert.deepStrictEqual(calls, [
      ["init", PROD_ENV], ["call", "walletApi", { action: "getMyWallet", zhenyanClientVersion: 3 }], ["upload", "fixture"],
      ["init", PROD_ENV], ["call", "walletApi", { action: "listBankCards", zhenyanClientVersion: 3 }],
      ["init", TEST_ENV], ["call", "homeConfigApi", { action: "getHomeConfig" }], ["upload", "develop-fixture"]
    ]);
    assert.equal(run("development").status, 0);
    assert.equal(fs.readFileSync(target, "utf8").replace(/\r\n/g, "\n"), before.replace(/\r\n/g, "\n"));
  } finally {
    delete global.wx;
  }
});
test("production-review disables UI preview even when envVersion is develop", () => {
  assert.equal(preview.isUiPreviewAllowed("develop", true, "production-review"), false);
  assert.equal(preview.isUiPreviewAllowed("develop", true, "development"), true);
});

async function main() {
  let passed = 0;
  for (const item of tests) {
    try {
      await item.run();
      passed += 1;
      console.log(`PASS ${item.name}`);
    } catch (error) {
      console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`);
    }
  }
  console.log(`\nMiniProgram build target tests: ${passed}/${tests.length} passed`);
  if (passed !== tests.length) process.exitCode = 1;
}
main();
