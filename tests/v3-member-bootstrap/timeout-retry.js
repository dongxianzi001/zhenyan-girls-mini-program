const assert = require("assert");
const Module = require("module");
const original = Module.prototype.require;
let firstResolve, firstV3Resolve, mode = "user", calls = [];
const success = (data) => ({ result: { success: true, data } });
const cloud = {
  getCloudReadyPromise: () => Promise.resolve(),
  callFunction({ data }) {
    calls.push(data.action);
    if (data.action === "ensureUser" && mode === "user") return new Promise((resolve) => { firstResolve = resolve; });
    if (data.action === "ensureV3Member" && mode === "v3") return new Promise((resolve) => { firstV3Resolve = resolve; });
    return Promise.resolve(data.action === "ensureUser" ? success({ user: { _id: "u" } }) : success({ member: { domain: "V3", userId: "u" } }));
  }
};
let user;
try {
  Module.prototype.require = function(name) {
    if (name === "../utils/cloud") return cloud;
    if (name === "../utils/timeout") return { withTimeout: (promise) => original.call(this, name).withTimeout(promise, 5) };
    return original.apply(this, arguments);
  };
  user = require("../../miniprogram/services/user");
} finally { Module.prototype.require = original; }
(async () => {
  const first = user.ensureCurrentUserReady();
  assert.strictEqual(first, user.ensureCurrentUserReady());
  await assert.rejects(first, { code: "REQUEST_TIMEOUT" });
  mode = "v3";
  const second = user.ensureCurrentUserReady();
  await assert.rejects(second, { code: "REQUEST_TIMEOUT" });
  mode = "success";
  const third = await user.ensureCurrentUserReady();
  assert.equal(third.v3Member.userId, "u");
  const beforeLate = calls.length;
  firstResolve(success({ user: { _id: "old" } }));
  firstV3Resolve(success({ member: { domain: "V3", userId: "old" } }));
  await Promise.resolve(); await Promise.resolve();
  assert.equal((await user.ensureCurrentUserReady()).v3Member.userId, "u");
  assert.equal(calls.length, beforeLate);
  console.log("V3 bootstrap timeouts allow retry and ignore late identity results");
})().catch((error) => { console.error(error); process.exitCode = 1; });
