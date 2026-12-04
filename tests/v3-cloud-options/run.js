const assert = require("assert");
const TEST_ENV = "zhenyan-test-d2grtc0azb3718b06";
const calls = [];
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: "develop" } }),
  cloud: {
    init: (options) => calls.push(["init", options]),
    callFunction: (options) => { calls.push(["call", options]); return Promise.resolve({}); },
    uploadFile: (options) => { calls.push(["upload", options]); return Promise.resolve({}); }
  }
};
const cloud = require("../../miniprogram/utils/cloud");

async function main() {
  await cloud.initCloudOnce({ valid: true, envId: TEST_ENV });
  await cloud.callFunction({ name: "example" });
  await cloud.uploadFile({ cloudPath: "test", filePath: "test" });
  await cloud.callFunction({ name: "example", config: { env: TEST_ENV } });
  const count = calls.length;
  await assert.rejects(cloud.callFunction({ name: "example", config: { env: "other" } }), { code: "TEST_ONLY_RUNTIME_REQUIRED" });
  await assert.rejects(cloud.uploadFile({ config: { env: "other" } }), { code: "TEST_ONLY_RUNTIME_REQUIRED" });
  await assert.rejects(cloud.callFunction({ config: { env: "" } }), { code: "TEST_ONLY_RUNTIME_REQUIRED" });
  assert.strictEqual(calls.length, count);
  console.log("V3 mini program cloud option tests passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
