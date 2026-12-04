const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const CLOUD_PATH = path.join(ROOT, "miniprogram", "utils", "cloud.js");
const USER_PATH = path.join(ROOT, "miniprogram", "services", "user.js");
const TEST_ENV = "zhenyan-test-d2grtc0azb3718b06";

let passed = 0;
async function test(name, run) {
  await run();
  passed += 1;
  console.log(`PASS ${name}`);
}
function source(file) { return fs.readFileSync(path.join(ROOT, file), "utf8"); }
function freshCloud(wxValue, appValue) {
  wxValue.getAccountInfoSync = () => ({ miniProgram: { envVersion: "develop" } });
  global.wx = wxValue;
  global.getApp = () => appValue || null;
  delete require.cache[require.resolve(CLOUD_PATH)];
  return require(CLOUD_PATH);
}
function loadUserWithCloud(cloudMock) {
  const cloudKey = require.resolve(CLOUD_PATH);
  const userKey = require.resolve(USER_PATH);
  const previousCloud = require.cache[cloudKey];
  require.cache[cloudKey] = { id: cloudKey, filename: cloudKey, loaded: true, exports: cloudMock };
  delete require.cache[userKey];
  const user = require(USER_PATH);
  if (previousCloud) require.cache[cloudKey] = previousCloud;
  else delete require.cache[cloudKey];
  return user;
}
function loadServiceWithMocks(serviceName, cloudMock, userMock) {
  const servicePath = path.join(ROOT, "miniprogram", "services", `${serviceName}.js`);
  const cloudKey = require.resolve(CLOUD_PATH);
  const userKey = require.resolve(USER_PATH);
  const serviceKey = require.resolve(servicePath);
  const previousCloud = require.cache[cloudKey];
  const previousUser = require.cache[userKey];
  require.cache[cloudKey] = { id: cloudKey, filename: cloudKey, loaded: true, exports: cloudMock };
  require.cache[userKey] = { id: userKey, filename: userKey, loaded: true, exports: userMock };
  delete require.cache[serviceKey];
  const service = require(servicePath);
  if (previousCloud) require.cache[cloudKey] = previousCloud; else delete require.cache[cloudKey];
  if (previousUser) require.cache[userKey] = previousUser; else delete require.cache[userKey];
  return service;
}

(async () => {
  await test("1 cloud calls wait for readiness instead of failing early", async () => {
    const events = [];
    const cloud = freshCloud({ cloud: {
      init() { events.push("init"); },
      callFunction() { events.push("call"); return Promise.resolve({ result: {} }); }
    } });
    const request = cloud.callFunction({ name: "userApi" });
    await Promise.resolve();
    assert.deepStrictEqual(events, []);
    cloud.initCloudOnce({ valid: true, envId: TEST_ENV });
    await request;
    assert.deepStrictEqual(events, ["init", "call"]);
  });

  await test("2 invalid environment still fails closed", async () => {
    const cloud = freshCloud({ cloud: { init() { throw new Error("must not initialize"); } } });
    await assert.rejects(cloud.initCloudOnce({ valid: false, envId: "", errorCode: "TEST_CLOUDBASE_ENV_ID_NOT_CONFIGURED" }), (error) => error.code === "TEST_CLOUDBASE_ENV_ID_NOT_CONFIGURED");
  });

  await test("3 cloud initialization runs exactly once", async () => {
    let count = 0;
    const cloud = freshCloud({ cloud: { init() { count += 1; } } });
    const environment = { valid: true, envId: TEST_ENV };
    await Promise.all([cloud.initCloudOnce(environment), cloud.initCloudOnce(environment)]);
    assert.equal(count, 1);
  });

  await test("4 App and page concurrency shares one ensureUser request", async () => {
    let count = 0;
    let finish;
    const response = new Promise((resolve) => { finish = resolve; });
    const user = loadUserWithCloud({
      getCloudReadyPromise: () => Promise.resolve(),
      callFunction: ({ data }) => { count += 1; return data.action === "ensureUser" ? response : Promise.resolve({ result: { success: true, data: { member: { domain: "V3", userId: "A" } } } }); }
    });
    const first = user.ensureCurrentUserReady();
    const second = user.ensureCurrentUserReady();
    assert.strictEqual(first, second);
    finish({ result: { success: true, data: { user: { _id: "A" } } } });
    await Promise.all([first, second]);
    assert.equal(count, 2);
  });

  await test("5 Mine waits for user bootstrap before dashboard", () => {
    const mine = source("miniprogram/pages/mine/index.js");
    assert.match(mine, /userService\.ensureCurrentUserReady\(\)/);
    assert.ok(mine.indexOf("userReady.catch") < mine.indexOf("businessService.getMyDashboard()"));
  });

  await test("6 bootstrap failure prevents businessApi execution", async () => {
    let calls = 0;
    const service = loadServiceWithMocks("business", { callFunction() { calls += 1; } }, {
      ensureCurrentUserReady: () => Promise.reject(Object.assign(new Error("failed"), { code: "USER_BOOTSTRAP_FAILED" }))
    });
    await assert.rejects(service.getMyDashboard(), /failed/);
    assert.equal(calls, 0);
  });

  await test("7 rejected bootstrap is cleared and can be retried", async () => {
    let count = 0;
    const user = loadUserWithCloud({
      getCloudReadyPromise: () => Promise.resolve(),
      callFunction: ({ data }) => {
        count += 1;
        if (count === 1) return Promise.reject(new Error("temporary"));
        if (data.action === "ensureV3Member") return Promise.resolve({ result: { success: true, data: { member: { domain: "V3", userId: "A" } } } });
        return Promise.resolve({ result: { success: true, data: { user: { _id: "A" } } } });
      }
    });
    await assert.rejects(user.ensureCurrentUserReady(), (error) => error.code === "USER_BOOTSTRAP_FAILED");
    const result = await user.ensureCurrentUserReady();
    assert.equal(result.user._id, "A");
    assert.equal(count, 3);
  });

  await test("8 App initializes CloudBase before starting user bootstrap", () => {
    const app = source("miniprogram/app.js");
    assert.ok(app.indexOf("cloudRuntime.initCloudOnce(cloudEnvironment)") < app.indexOf("this.ensureCurrentUserReady().catch"));
    assert.doesNotMatch(app, /userReadyPromise/);
  });

  await test("9 a fresh user bootstrap calls userApi ensureUser", async () => {
    const requests = [];
    const user = loadUserWithCloud({
      getCloudReadyPromise: () => Promise.resolve(),
      callFunction: (options) => { requests.push(options); return Promise.resolve(options.data.action === "ensureUser" ? { result: { success: true, data: { user: { _id: "NEW" } } } } : { result: { success: true, data: { member: { domain: "V3", userId: "NEW" } } } }); }
    });
    await user.ensureCurrentUserReady();
    assert.deepStrictEqual(requests, [{ name: "userApi", data: { action: "ensureUser" } }, { name: "userApi", data: { action: "ensureV3Member" } }]);
  });

  await test("10 successful bootstrap is reused for an existing user", async () => {
    let count = 0;
    const user = loadUserWithCloud({
      getCloudReadyPromise: () => Promise.resolve(),
      callFunction: ({ data }) => { count += 1; return Promise.resolve(data.action === "ensureUser" ? { result: { success: true, data: { user: { _id: "A" } } } } : { result: { success: true, data: { member: { domain: "V3", userId: "A" } } } }); }
    });
    await user.ensureCurrentUserReady();
    await user.ensureCurrentUserReady();
    assert.equal(count, 2);
  });

  await test("11 WeChat A and B remain isolated by the shared server identity helper", () => {
    const helper = source("cloudfunctions/shared/wechat-identity.js");
    assert.match(helper, /getWXContext\(\)/);
    assert.match(helper, /WECHAT_IDENTITY_NOT_AVAILABLE/);
  });

  await test("12 client event identity still cannot override server WXContext", () => {
    ["userApi", "businessApi", "referralApi", "orderApi", "addressApi", "walletApi"].forEach((name) => {
      const code = source(`cloudfunctions/${name}/index.js`);
      assert.doesNotMatch(code, /event\.(?:openid|openId|userId)/);
    });
  });

  await test("13 disabled UI Preview keeps the real data path", () => {
    const preview = require(path.join(ROOT, "miniprogram", "config", "ui-preview.js"));
    assert.equal(preview.UI_PREVIEW_MODE, false);
    assert.equal(preview.isUiPreviewAllowed("develop", false), false);
  });

  await test("14 development remains locked to TEST", () => {
    const environment = require(path.join(ROOT, "miniprogram", "config", "environment.js"));
    assert.equal(environment.resolveCloudEnvironment("develop").envId, "zhenyan-test-d2grtc0azb3718b06");
  });

  await test("15 trial and release cannot access any environment", () => {
    const environment = require(path.join(ROOT, "miniprogram", "config", "environment.js"));
    assert.equal(environment.resolveCloudEnvironment("trial", "anything").valid, false);
    assert.equal(environment.resolveCloudEnvironment("release", "anything").valid, false);
  });

  await test("16 develop has no production fallback", () => {
    const environment = require(path.join(ROOT, "miniprogram", "config", "environment.js"));
    const production = environment.PRODUCTION_CLOUDBASE_ENV_ID;
    const value = environment.resolveCloudEnvironment("develop", production);
    assert.equal(value.valid, false);
    assert.equal(value.envId, "");
  });

  await test("17 every current-user business service uses the shared bootstrap gate", () => {
    ["business", "referral", "order", "address", "wallet", "replacement", "agent"].forEach((name) => {
      const code = source(`miniprogram/services/${name}.js`);
      assert.match(code, /userService\.ensureCurrentUserReady\(\)/, name);
    });
  });

  await test("18 public product reads are not blocked by user bootstrap", () => {
    const product = source("miniprogram/services/product.js");
    const home = source("miniprogram/services/home-config.js");
    assert.doesNotMatch(product, /ensureCurrentUserReady/);
    assert.doesNotMatch(home, /ensureCurrentUserReady/);
  });

  console.log(`First user bootstrap race tests: ${passed}/${passed} PASS`);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
