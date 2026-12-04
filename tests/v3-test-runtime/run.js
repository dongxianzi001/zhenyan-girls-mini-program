const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");
const { TEST_ENV_ID, isTestRuntime } = require("../../cloudfunctions/shared/test-runtime");

assert.strictEqual(isTestRuntime({ TCB_ENV: TEST_ENV_ID }), true);
assert.strictEqual(isTestRuntime({ SCF_NAMESPACE: TEST_ENV_ID }), true);
assert.strictEqual(isTestRuntime({ TCB_ENV: TEST_ENV_ID, SCF_NAMESPACE: TEST_ENV_ID }), true);
assert.strictEqual(isTestRuntime({}, { namespace: TEST_ENV_ID }), true);
assert.strictEqual(isTestRuntime({ TCB_ENV: TEST_ENV_ID }, { namespace: "other" }), false);
for (const env of [{}, { TCB_ENV: "production" }, { TCB_ENV: TEST_ENV_ID, SCF_NAMESPACE: "production" }, { TCB_ENV: 12 }]) {
  assert.strictEqual(isTestRuntime(env), false);
}
const root = path.resolve(__dirname, "../../cloudfunctions");
const functions = fs.readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "shared" && fs.existsSync(path.join(root, entry.name, "index.js")));
assert.ok(functions.length >= 22);
assert.ok(functions.some((entry) => entry.name === "v3EconomyWorker"));
for (const entry of functions) {
  const source = fs.readFileSync(path.join(root, entry.name, "index.js"), "utf8");
  assert.match(source, /require\("\.\/_shared\/test-runtime"\)/, entry.name);
  if (entry.name === "walletApi") {
    assert.match(source, /exports\.main\s*=\s*async\s*\([^\n]*\)\s*=>\s*\{\s*const test = isTestRuntime\(process\.env, context\);\s*const withdrawalReleased = isFormalWalletRuntime\(process\.env, context\);\s*const formal = withdrawalReleased \|\| isFormalOrderRuntime\(process\.env, context\);\s*if \(!test && !formal\)/);
    continue;
  }
  if (entry.name === "adminRewardApi") {
    assert.match(source, /const test = isTestRuntime\(process\.env, context\);\s*const formalWallet = isFormalWalletRuntime\(process\.env, context\);\s*const formalNational = isFormalNationalPreviewRuntime\(process\.env, context\);\s*const formalWeekly = process\.env\.V3_FORMAL_ADMIN_RELEASE === "enabled" && isFormalOrderRuntime\(process\.env, context\);\s*if \(!test && !formalWallet && !formalNational && !formalWeekly\)/);
    continue;
  }
  if (entry.name === "adminOrderApi") {
    assert.match(source, /exports\.main\s*=\s*async\s*\([^\n]*\)\s*=>\s*\{\s*const test = isTestRuntime\(process\.env, context\);\s*const formalPayment = isFormalPaymentRuntime\(process\.env, context\);\s*const formalOrder = isFormalOrderRuntime\(process\.env, context\);\s*const formal = formalPayment \|\| formalOrder;\s*if \(!test && !formal\)/);
    continue;
  }
  if (entry.name === "adminProductApi") {
    assert.match(source, /const test = isTestRuntime\(process\.env, context\);\s*const formal = process\.env\.V3_FORMAL_PRODUCT_IMAGES === "enabled" && inFormalEnvironment\(process\.env, context\);\s*if \(!test && !formal\)/);
    continue;
  }
  if (entry.name === "adminHomeConfigApi") {
    assert.match(source, /const test = isTestRuntime\(process\.env, context\);\s*const formal = process\.env\.V3_FORMAL_ADMIN_RELEASE === "enabled" && isFormalHomeRuntime\(process\.env, context\);\s*if \(!test && !formal\)/);
    continue;
  }
  if (["adminAuthApi", "adminUserApi"].includes(entry.name)) {
    assert.match(source, /const test = isTestRuntime\(process\.env, context\);\s*const formal = process\.env\.V3_FORMAL_ADMIN_RELEASE === "enabled" && inFormalEnvironment\(process\.env, context\);\s*if \(!test && !formal\)/);
    continue;
  }
  if (["orderApi", "productApi", "v3EconomyWorker", "userApi", "addressApi", "referralApi", "homeConfigApi"].includes(entry.name)) {
    assert.match(source, /exports\.main\s*=\s*async\s*\([^\n]*\)\s*=>\s*\{\s*const test = isTestRuntime\(process\.env, context\);\s*const formal = isFormalOrderRuntime\(process\.env, context\);\s*if \(!test && !formal\)/);
    continue;
  }
  if (entry.name === "adminAgentApi") {
    assert.match(source, /const test = isTestRuntime\(process\.env, context\);\s*const formal = isFormalMonthlyRuntime\(process\.env, context\);\s*const formalRead = process\.env\.V3_FORMAL_ADMIN_RELEASE === "enabled" && inFormalEnvironment\(process\.env, context\);\s*if \(!test && !formal && !formalRead\)/);
    continue;
  }
  if (entry.name === "v3MonthlyWorker") {
    assert.match(source, /exports\.main\s*=\s*async\s*\([^\n]*\)\s*=>\s*\{\s*const test = isTestRuntime\(process\.env, context\);\s*const formal = isFormalMonthlyRuntime\(process\.env, context\);\s*if \(!test && !formal\)/);
    continue;
  }
  if (entry.name === "v3WeeklyWorker") {
    assert.match(source, /exports\.main\s*=\s*async\s*\([^\n]*\)\s*=>\s*\{\s*const test = isTestRuntime\(process\.env, context\);\s*const formal = isFormalDirectWeekRuntime\(process\.env, context\);\s*if \(!test && !formal\)/);
    continue;
  }
  if (entry.name === "businessApi") {
    assert.match(source, /exports\.main\s*=\s*async\s*\([^\n]*\)\s*=>\s*\{\s*\/\/[^\n]*\n\s*if \(!isTestRuntime\(process\.env, context\) && !inFormalEnvironment\(process\.env, context\)\)/);
    continue;
  }
  assert.match(source, /exports\.main\s*=\s*async\s*\([^\n]*\)\s*=>\s*\{\s*if \(!isTestRuntime\(process\.env, (?:context|runtimeContext)\)\)/, entry.name);
}
async function main() {
  let databaseWrites = 0;
  const db = { command: {}, collection() { databaseWrites += 1; throw new Error("DATABASE_MUST_NOT_BE_USED"); } };
  const cloud = { DYNAMIC_CURRENT_ENV: "mock", init() {}, database: () => db, getWXContext: () => ({ OPENID: "test" }) };
  const originalRequire = Module.prototype.require;
  let orderApi;
  try {
    Module.prototype.require = function (name) { return name === "wx-server-sdk" ? cloud : originalRequire.apply(this, arguments); };
    orderApi = require("../../cloudfunctions/orderApi/index");
  } finally { Module.prototype.require = originalRequire; }
  const previousEnv = process.env.TCB_ENV;
  const previousNamespace = process.env.SCF_NAMESPACE;
  try {
    delete process.env.TCB_ENV;
    delete process.env.SCF_NAMESPACE;
    const response = await orderApi.main({ action: "createOrder", envId: TEST_ENV_ID });
    assert.strictEqual(response.code, "TEST_ENVIRONMENT_REQUIRED");
    assert.strictEqual(databaseWrites, 0);
    const allowedContext = await orderApi.main({ action: "requestRefund" }, { namespace: TEST_ENV_ID });
    assert.strictEqual(allowedContext.code, "REFUND_APPLICATION_DISABLED");
    process.env.TCB_ENV = TEST_ENV_ID;
    process.env.SCF_NAMESPACE = "unexpected-environment";
    const conflicting = await orderApi.main({ action: "createOrder" }, { namespace: TEST_ENV_ID });
    assert.strictEqual(conflicting.code, "TEST_ENVIRONMENT_REQUIRED");
    assert.strictEqual(databaseWrites, 0);
  } finally {
    if (previousEnv === undefined) delete process.env.TCB_ENV; else process.env.TCB_ENV = previousEnv;
    if (previousNamespace === undefined) delete process.env.SCF_NAMESPACE; else process.env.SCF_NAMESPACE = previousNamespace;
  }
  await verifyFormalAdmin();
  console.log("V3 TEST runtime guard tests passed");
}

async function verifyFormalAdmin() {
  const policy = await import("../../admin-web/src/config/environment-policy.js");
  const namespace = policy.PRODUCTION_CLOUDBASE_ENV_ID;
  const config = { mode: "production", isBuild: true, appEnv: "production", configuredEnvId: namespace,
    publishableKey: "fixture-public-key", formalRelease: "enabled" };
  assert.throws(() => policy.assertAdminProductionConfig({ ...config, formalRelease: "" }), { code: policy.PRODUCTION_RELEASE_ERROR });
  assert.throws(() => policy.assertAdminProductionConfig({ ...config, configuredEnvId: TEST_ENV_ID }), { code: policy.PRODUCTION_ENV_ID_ERROR });
  assert.throws(() => policy.assertAdminProductionConfig({ ...config, publishableKey: "" }), { code: policy.PRODUCTION_KEY_ERROR });
  assert.throws(() => policy.assertAdminProductionConfig({ ...config, mode: "development" }), { code: policy.DEVELOPMENT_PRODUCTION_ENV_ERROR });
  assert.throws(() => policy.assertAdminProductionConfig({ ...config, isBuild: false }), { code: policy.DEVELOPMENT_PRODUCTION_ENV_ERROR });
  assert.strictEqual(policy.resolveAdminEnvironment(config).envId, namespace);
  assert.strictEqual(policy.resolveAdminEnvironment({ ...config, formalRelease: "" }).envId, "");
  const router = fs.readFileSync(path.resolve(__dirname, "../../admin-web/src/router/index.js"), "utf8");
  assert.match(router, /if \(formal && !to.meta.formal\) return homePath/);

  let uid = "outsider", reads = 0;
  const memberReads = [];
  const member = { _id: "fixture-user", openid: "fixture-opaque-openid", phone: "13900000000" };
  const owned = { openid: member.openid, status: "RECEIVED" };
  const orders = [
    { ...owned, _id: "legacy" },
    { ...owned, _id: "formal", economicDomain: "V3", fundDomain: "FORMAL", isTestData: false },
    { ...owned, _id: "simulated", economicDomain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true },
    { ...owned, _id: "unverified", economicDomain: "V3" }
  ];
  const db = { collection(name) {
    if (name !== "systemSettings") {
      memberReads.push(name);
      assert.notStrictEqual(name, "addresses");
      const data = name === "users" ? [member] : name === "orders" ? orders : [];
      return { where: () => ({ orderBy() { return this; }, skip() { return this; }, limit() { return this; },
        async get() { return { data: data.slice() }; }, async count() { return { total: data.length }; } }) };
    }
    reads++;
    return { where: ({ key }) => ({ limit: () => ({ get: async () => ({ data: [
      { value: key === "adminUids" ? ["fixture-admin"] : [] }
    ] }) }) }) };
  }, command: { in: (values) => values } };
  const original = Module.prototype.require;
  let api, memberApi;
  try {
    Module.prototype.require = function (name) {
      if (name === "wx-server-sdk") return { init() {}, database: () => db };
      if (name === "@cloudbase/node-sdk") return { init: () => ({ auth: () => ({ getUserInfo: () => ({ uid }) }) }) };
      return original.apply(this, arguments);
    };
    api = require("../../cloudfunctions/adminAuthApi/index.js");
    memberApi = require("../../cloudfunctions/adminUserApi/index.js");
  } finally { Module.prototype.require = original; }
  const variables = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_ADMIN_RELEASE"];
  const previous = variables.map((key) => process.env[key]);
  try {
    process.env.TCB_ENV = namespace;
    delete process.env.SCF_NAMESPACE;
    delete process.env.V3_FORMAL_ADMIN_RELEASE;
    const event = { action: "getAdminStatus", V3_FORMAL_ADMIN_RELEASE: "enabled", uid: "fixture-admin" };
    assert.strictEqual((await api.main(event, { namespace })).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env.V3_FORMAL_ADMIN_RELEASE = "enabled";
    assert.strictEqual((await api.main(event, { namespace: TEST_ENV_ID })).code, "TEST_ENVIRONMENT_REQUIRED");
    assert.strictEqual(reads, 0);
    assert.strictEqual((await api.main(event, { namespace })).data.isAdmin, false);
    assert.strictEqual((await memberApi.main({ action: "listUsers", uid: "fixture-admin" }, { namespace })).code, "ADMIN_FORBIDDEN");
    assert.deepStrictEqual(memberReads, []);
    uid = "fixture-admin";
    assert.deepStrictEqual((await api.main(event, { namespace })).data, { isAdmin: true });
    assert.strictEqual((await memberApi.main({ action: "updateAdminRemark" }, { namespace })).code, "MEMBER_READ_ONLY");
    assert.deepStrictEqual(memberReads, []);
    const list = (await memberApi.main({ action: "listUsers" }, { namespace })).data;
    assert.strictEqual(list.formalUsers, true);
    assert.strictEqual(list.list[0].orderCount, 2);
    assert.strictEqual(list.list[0].maskedPhone, "139****0000");
    const detail = (await memberApi.main({ action: "getUserDetail", userId: member._id }, { namespace })).data;
    assert.strictEqual(detail.formalUsers, true);
    assert.deepStrictEqual(detail.recentOrders.map((order) => order._id).sort(), ["formal", "legacy"]);
    assert.deepStrictEqual(detail.addresses, []);
    assert(!JSON.stringify(detail).includes(member.phone));
    assert(!JSON.stringify(detail).includes(member.openid));
  } finally {
    variables.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
