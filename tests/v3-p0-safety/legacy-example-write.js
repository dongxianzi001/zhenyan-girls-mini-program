const assert = require("assert");
const Module = require("module");
const env = "zhenyan-test-d2grtc0azb3718b06";
let writes = 0;
const db = { collection() { writes += 1; throw new Error("unexpected database access"); }, createCollection() { writes += 1; } };
const cloud = { DYNAMIC_CURRENT_ENV: "test", init() {}, database: () => db,
  getWXContext: () => ({ OPENID: "test-user" }), uploadFile() { writes += 1; }, openapi: { wxacode: { get() { writes += 1; } } } };
const original = Module.prototype.require;
try { Module.prototype.require = function (name) { return name === "wx-server-sdk" ? cloud : original.apply(this, arguments); };
  var initializer = require("../../cloudfunctions/initDatabase/index.js");
  var example = require("../../cloudfunctions/quickstartFunctions/index.js");
} finally { Module.prototype.require = original; }
(async () => {
  assert.strictEqual((await initializer.main({}, { namespace: env })).code, "LEGACY_INITIALIZER_DISABLED");
  assert.strictEqual((await initializer.main({}, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  for (const type of ["getMiniProgramCode", "createCollection", "updateRecord", "insertRecord", "deleteRecord"]) {
    assert.strictEqual((await example.main({ type, data: {} }, { namespace: env })).code, "LEGACY_EXAMPLE_WRITE_DISABLED");
    assert.strictEqual((await example.main({ type }, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  }
  assert.strictEqual((await example.main({ type: "getOpenId" }, { namespace: env })).openid, "test-user");
  assert.strictEqual(writes, 0);
  console.log("Legacy example write actions are disabled");
})().catch((error) => { console.error(error); process.exitCode = 1; });
