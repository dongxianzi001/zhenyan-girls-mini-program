const assert = require("assert");
const Module = require("module");

let admin = true, touched = 0;
const db = { command: {}, collection() { touched++; throw new Error("unexpected database access"); },
  runTransaction() { touched++; throw new Error("unexpected transaction"); } };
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
  api = require("../../cloudfunctions/adminRewardApi/index");
} finally { Module.prototype.require = original; }

(async () => {
  const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  for (const action of ["approveReplacementRecord", "rejectReplacementRecord"]) {
    const result = await api.main({ action, recordId: "history", reviewRemark: "test" }, context);
    assert.strictEqual(result.code, "REPLACEMENT_POLICY_UNDECIDED");
    admin = false;
    const denied = await api.main({ action, recordId: "history", reviewRemark: "test" }, context);
    assert.strictEqual(denied.code, "ADMIN_FORBIDDEN");
    admin = true;
  }
  assert.strictEqual(touched, 0);
  console.log("Historical replacement review writes are disabled for all callers");
})().catch((error) => { console.error(error); process.exitCode = 1; });
