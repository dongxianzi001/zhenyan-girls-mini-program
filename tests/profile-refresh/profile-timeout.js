const assert = require("assert");
const Module = require("module");
let page, resolveFirst;
const user = { getProfile: () => new Promise((resolve) => { resolveFirst = resolve; }) };
global.Page = (value) => { page = value; };
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/user") return user;
    if (name === "../../utils/timeout") return { withTimeout: (request) => original.call(this, name).withTimeout(request, 5) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/profile/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(patch) { Object.assign(this.data, patch); };
(async () => {
  await page.loadProfile();
  assert.equal(page.data.loading, false); assert.ok(page.data.error);
  user.getProfile = async () => ({ user: { nickname: "new", phone: "" } });
  await page.retry();
  assert.equal(page.data.error, ""); assert.equal(page.data.form.nickname, "new");
  resolveFirst({ user: { nickname: "stale" } });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(page.data.form.nickname, "new");
  console.log("Profile load timeout, retry and late response passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
