const assert = require("assert");
const Module = require("module");
const row = { _id: "u", openid: "openid", inviteCode: "EXISTING", nickname: "旧昵称", phone: "13800000000" };
let writes = 0;
const db = {
  serverDate: () => new Date("2026-11-09T00:00:00Z"),
  collection() { return { doc() { return { async update({ data }) { writes++; Object.assign(row, data); } }; } }; },
  async runTransaction(callback) { return { result: await callback({ collection() { return {
    where() { return { limit() { return { async get() { return { data: [row] }; } }; } }; },
    doc() { return { async update() { writes++; } }; }
  }; } }) }; }
};
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: "openid" }) };
const original = Module.prototype.require;
let api;
try { Module.prototype.require = function (name) { return name === "wx-server-sdk" ? cloud : original.apply(this, arguments); }; api = require("../../cloudfunctions/userApi/index.js"); }
finally { Module.prototype.require = original; }
async function main() {
  const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  for (const phone of ["123", "138000000001", "1380000abc1"]) {
    const result = await api.main({ action: "updateProfile", profile: { phone } }, ctx);
    assert.strictEqual(result.code, "INVALID_PHONE");
    assert.strictEqual(writes, 0);
    assert.strictEqual(row.phone, "13800000000");
  }
  assert.strictEqual((await api.main({ action: "updateProfile", profile: { phone: "13900000000" } }, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  const result = await api.main({ action: "updateProfile", profile: { phone: " 13900000000 " } }, ctx);
  assert.strictEqual(result.success, true);
  assert.strictEqual(row.phone, "13900000000");
  const cleared = await api.main({ action: "updateProfile", profile: { phone: "" } }, ctx);
  assert.strictEqual(cleared.success, true);
  assert.strictEqual(row.phone, "");
  console.log("Profile phone validation rejects invalid input before database writes");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
