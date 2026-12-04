const assert = require("assert");
const Module = require("module");
const env = "zhenyan-test-d2grtc0azb3718b06";
let admin = false, databaseCalls = 0;
const db = { command: {}, collection() { databaseCalls += 1; throw new Error("unexpected database access"); } };
const cloud = { DYNAMIC_CURRENT_ENV: "test", init() {}, database: () => db };
const identity = { isAdmin: async () => ({ isAdmin: admin, identity: { uid: "test-admin" } }) };
const original = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return cloud;
    if (name === "./adminIdentity") return identity;
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminRewardApi/index.js");
} finally { Module.prototype.require = original; }
(async () => {
  for (const action of ["assignRegionAgent", "deactivateRegionAgent"]) {
    admin = false;
    assert.strictEqual((await api.main({ action }, { namespace: env })).code, "ADMIN_FORBIDDEN");
    admin = true;
    assert.strictEqual((await api.main({ action }, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
    assert.strictEqual((await api.main({ action }, { namespace: env })).code, "LEGACY_REGION_READ_ONLY");
  }
  assert.strictEqual(databaseCalls, 0);
  console.log("Legacy region assignment and deactivation are read-only");
})().catch((error) => { console.error(error); process.exitCode = 1; });
