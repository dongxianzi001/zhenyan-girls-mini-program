const assert = require("assert");
const Module = require("module");
let databaseCalls = 0;
const db = { command: { in: () => [] }, collection() { databaseCalls += 1; throw new Error("unexpected database access"); } };
const cloud = { init() {}, database: () => db };
const original = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) { return name === "wx-server-sdk" ? cloud : original.apply(this, arguments); };
  api = require("../../cloudfunctions/referralApi/index.js");
} finally { Module.prototype.require = original; }
async function main() {
  const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  const result = await api.main({ action: "acceptInvite", inviteCode: "ABCDEFGH", openid: "forged" }, context);
  assert.strictEqual(result.code, "WECHAT_IDENTITY_NOT_AVAILABLE");
  assert.strictEqual(databaseCalls, 0);
  assert.strictEqual((await api.main({ action: "acceptInvite" }, {})).code, "TEST_ENVIRONMENT_REQUIRED");
  assert.strictEqual(databaseCalls, 0);
  console.log("V3 legacy referral write guard tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
