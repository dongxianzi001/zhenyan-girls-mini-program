const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const { createRequire } = require("module");
const file = path.resolve(__dirname, "../../cloudfunctions/userApi/index.js");
const users = [{ _id: "u1", openid: "wx-a", phone: "13800000000" }, { _id: "u2", openid: "wx-b" }];
let identity = "wx-a", calls = 0, writes = 0;
const db = {
  serverDate: () => new Date(),
  collection() { let filter; return {
    where(value) { filter = value; return this; }, limit() { return this; },
    async get() { return { data: users.filter((item) => item.openid === filter.openid) }; },
    doc(id) { return { update: async ({ data }) => { writes++; Object.assign(users.find((item) => item._id === id), data); } }; }
  }; }
};
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: identity }), openapi: { phonenumber: {
  async getPhoneNumber() { calls++; throw new Error("disabled phone API was called"); }
} } };
const localRequire = createRequire(file);
const sandbox = { exports: {}, console, process: { env: {} }, require: (id) => id === "wx-server-sdk" ? cloud : localRequire(id) };
const source = fs.readFileSync(file, "utf8");
vm.runInNewContext(source, sandbox, { filename: file });
const invoke = (event, namespace = "zhenyan-test-d2grtc0azb3718b06") => sandbox.exports.main(event, { namespace });
(async () => {
  let result = await invoke({ action: "bindWechatPhone", phoneCode: "one-time-code", openid: "wx-b", userId: "u2" }, "other");
  assert.equal(result.code, "TEST_ENVIRONMENT_REQUIRED"); assert.equal(calls, 0);
  result = await invoke({ action: "bindWechatPhone", phoneCode: "one-time-code" });
  assert.equal(result.code, "PHONE_BINDING_NOT_ENABLED"); assert.equal(calls, 0); assert.equal(writes, 0);
  for (const phoneCode of ["", "one-time-code", "x".repeat(300)]) {
    result = await invoke({ action: "bindWechatPhone", phoneCode, openid: "wx-b", userId: "u2" });
    assert.equal(result.code, "PHONE_BINDING_NOT_ENABLED");
  }
  assert.equal(calls, 0); assert.equal(writes, 0);
  assert.equal(users[0].phone, "13800000000");
  assert.ok(!source.includes("cloud.openapi.phonenumber.getPhoneNumber"));
  identity = "";
  result = await invoke({ action: "bindWechatPhone", phoneCode: "one-time-code" });
  assert.equal(result.code, "WECHAT_IDENTITY_NOT_AVAILABLE"); assert.equal(writes, 0);
  console.log("Disabled WeChat phone binding environment, identity and no-write tests passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
