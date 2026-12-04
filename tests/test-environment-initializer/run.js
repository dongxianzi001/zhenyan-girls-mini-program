const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  PRODUCTION_ENV_ID,
  RESET_CONFIRMATION,
  SEED_CONFIRMATION,
  SEED_NAMESPACE,
  TEST_ENV_ID,
  assertTestEnvironment
} = require("../../cloudfunctions/initTestEnvironment/lib/constants");
const { TEST_BANK_CARD, TEST_PAYMENT_QR, getSeedDocuments } = require("../../cloudfunctions/initTestEnvironment/lib/seed-data");
const { executeAction } = require("../../cloudfunctions/initTestEnvironment/lib/actions");
const { logEnvironmentDiagnostic, resolveRuntimeEnvironment } = require("../../cloudfunctions/initTestEnvironment/lib/environment");
const {
  getTestEnvironmentStatus,
  prepareStructure,
  resetTestData,
  seedTestData
} = require("../../cloudfunctions/initTestEnvironment/lib/initializer");

function clone(value) { return structuredClone(value); }
function match(item, query) { return Object.entries(query || {}).every(([key, value]) => item[key] === value); }

class MemoryQuery {
  constructor(db, name, query) { this.db = db; this.name = name; this.query = query || {}; this.max = Infinity; }
  where(query) { return new MemoryQuery(this.db, this.name, query); }
  limit(value) { this.max = value; return this; }
  async get() {
    const map = this.db.collections.get(this.name);
    if (!map) { const error = new Error(`collection ${this.name} not exist`); error.code = "DATABASE_COLLECTION_NOT_EXIST"; throw error; }
    return { data: [...map.values()].filter((item) => match(item, this.query)).slice(0, this.max).map(clone) };
  }
  async count() {
    const map = this.db.collections.get(this.name);
    if (!map) { const error = new Error(`collection ${this.name} not exist`); error.code = "DATABASE_COLLECTION_NOT_EXIST"; throw error; }
    return { total: [...map.values()].filter((item) => match(item, this.query)).length };
  }
  doc(id) { return new MemoryDocument(this.db, this.name, id); }
  async add({ data }) {
    const map = this.db.collections.get(this.name);
    if (!map) throw new Error(`collection ${this.name} not exist`);
    if (map.has(data._id)) throw new Error("duplicate _id");
    map.set(data._id, clone(data));
    this.db.documentWrites += 1;
    return { _id: data._id };
  }
}

class MemoryDocument {
  constructor(db, name, id) { this.db = db; this.name = name; this.id = id; }
  async get() {
    const map = this.db.collections.get(this.name);
    if (!map || !map.has(this.id)) { const error = new Error("document not found"); error.code = "DOCUMENT_NOT_FOUND"; throw error; }
    return { data: clone(map.get(this.id)) };
  }
  async update({ data }) {
    const map = this.db.collections.get(this.name);
    if (!map || !map.has(this.id)) throw new Error("document not found");
    map.set(this.id, Object.assign({}, map.get(this.id), clone(data)));
    this.db.documentWrites += 1;
    return { stats: { updated: 1 } };
  }
  async remove() {
    const map = this.db.collections.get(this.name);
    if (map) map.delete(this.id);
    this.db.documentWrites += 1;
    return { stats: { removed: 1 } };
  }
}

class MemoryDb {
  constructor() { this.collections = new Map(); this.collectionWrites = 0; this.documentWrites = 0; }
  collection(name) { return new MemoryQuery(this, name, {}); }
  async createCollection(name) {
    if (this.collections.has(name)) throw new Error("collection already exists");
    this.collections.set(name, new Map());
    this.collectionWrites += 1;
  }
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function throwsCode(fn, code) { assert.throws(fn, (error) => error && error.code === code); }

test("1 initTestEnvironment allows only the fixed test environment", () => {
  assert.strictEqual(assertTestEnvironment(TEST_ENV_ID), TEST_ENV_ID);
});
test("2 production environment is always rejected", () => {
  throwsCode(() => assertTestEnvironment(PRODUCTION_ENV_ID), "PRODUCTION_ENVIRONMENT_FORBIDDEN");
});
test("3 missing environment is rejected", () => {
  throwsCode(() => assertTestEnvironment(""), "CLOUD_ENVIRONMENT_NOT_DETECTED");
});
test("4 unrelated environment cannot impersonate the test environment", () => {
  throwsCode(() => assertTestEnvironment("another-test-env"), "TEST_ENVIRONMENT_NOT_ALLOWED");
});
test("5 prepareStructure creates collections without writing Seed", async () => {
  const db = new MemoryDb();
  const result = await prepareStructure({ db, envId: TEST_ENV_ID });
  assert.strictEqual(result.createdCollections.length, 23);
  assert.strictEqual(result.existingCollections.length, 0);
  assert.strictEqual(result.failedCollections.length, 0);
  assert.strictEqual(db.documentWrites, 0);
  assert.strictEqual([...db.collections.values()].reduce((sum, map) => sum + map.size, 0), 0);
});
test("6 prepareStructure is idempotent", async () => {
  const db = new MemoryDb();
  await prepareStructure({ db, envId: TEST_ENV_ID });
  const result = await prepareStructure({ db, envId: TEST_ENV_ID });
  assert.strictEqual(result.createdCollections.length, 0);
  assert.strictEqual(result.existingCollections.length, 23);
  assert.strictEqual(result.failedCollections.length, 0);
  assert.strictEqual(db.collectionWrites, 23);
  assert.strictEqual(db.documentWrites, 0);
});
test("7 seedTestData rejects a missing or incorrect confirmation phrase", async () => {
  const db = new MemoryDb();
  await prepareStructure({ db, envId: TEST_ENV_ID });
  await assert.rejects(() => seedTestData({ db, envId: TEST_ENV_ID }), (error) => error.code === "SEED_CONFIRMATION_REQUIRED");
  await assert.rejects(() => seedTestData({ db, envId: TEST_ENV_ID, confirmation: "force=true" }), (error) => error.code === "SEED_CONFIRMATION_REQUIRED");
  assert.strictEqual(db.documentWrites, 0);
});
test("8 seedTestData accepts only the exact Seed confirmation", async () => {
  const db = new MemoryDb();
  await prepareStructure({ db, envId: TEST_ENV_ID });
  const result = await seedTestData({ db, envId: TEST_ENV_ID, confirmation: SEED_CONFIRMATION });
  assert(result.seed.created > 0);
  assert(result.warning.includes("REQUIRED UNIQUE INDEX"));
});
test("9 status is read-only", async () => {
  const db = new MemoryDb();
  await prepareStructure({ db, envId: TEST_ENV_ID });
  await seedTestData({ db, envId: TEST_ENV_ID, confirmation: SEED_CONFIRMATION });
  const collectionWrites = db.collectionWrites;
  const documentWrites = db.documentWrites;
  const result = await getTestEnvironmentStatus({ db, envId: TEST_ENV_ID });
  assert.strictEqual(result.existingCollections.length, 23);
  assert.strictEqual(result.missingCollections.length, 0);
  assert.strictEqual(result.seedExists, true);
  assert(result.seedCount > 0);
  assert.strictEqual(db.collectionWrites, collectionWrites);
  assert.strictEqual(db.documentWrites, documentWrites);
});
test("10 all four operations reject production", async () => {
  const db = new MemoryDb();
  const calls = [
    () => prepareStructure({ db, envId: PRODUCTION_ENV_ID }),
    () => seedTestData({ db, envId: PRODUCTION_ENV_ID, confirmation: SEED_CONFIRMATION }),
    () => getTestEnvironmentStatus({ db, envId: PRODUCTION_ENV_ID }),
    () => resetTestData({ db, envId: PRODUCTION_ENV_ID, confirmation: RESET_CONFIRMATION })
  ];
  for (const call of calls) {
    await assert.rejects(call, (error) => error.code === "PRODUCTION_ENVIRONMENT_FORBIDDEN");
  }
});
test("11 reset keeps an independent confirmation phrase", async () => {
  const db = new MemoryDb();
  await assert.rejects(
    () => resetTestData({ db, envId: TEST_ENV_ID, confirmation: SEED_CONFIRMATION }),
    (error) => error.code === "RESET_CONFIRMATION_REQUIRED"
  );
});
test("12 repeated Seed writes are idempotent", async () => {
  const db = new MemoryDb();
  await prepareStructure({ db, envId: TEST_ENV_ID });
  const first = await seedTestData({ db, envId: TEST_ENV_ID, confirmation: SEED_CONFIRMATION });
  const before = [...db.collections.values()].reduce((total, map) => total + map.size, 0);
  const second = await seedTestData({ db, envId: TEST_ENV_ID, confirmation: SEED_CONFIRMATION });
  const after = [...db.collections.values()].reduce((total, map) => total + map.size, 0);
  assert(first.seed.created > 0);
  assert.strictEqual(second.seed.created, 0);
  assert(second.seed.alreadyExists > 0);
  assert.strictEqual(after, before);
});
test("13 seed contains no real-looking mainland mobile number", () => {
  assert.strictEqual(/(?:^|\D)1[3-9]\d{9}(?:\D|$)/.test(JSON.stringify(getSeedDocuments())), false);
});
test("14 settlement fixture uses only the explicit test bank card", () => {
  const requests = getSeedDocuments().withdrawRequests;
  assert(requests.length > 0);
  assert(requests.every((item) => item.accountInfoSnapshot.bankCardNo === TEST_BANK_CARD));
  assert(requests.every((item) => String(item.accountInfoSnapshot.payeeName).startsWith("测试")));
});
test("15 payment configuration is an unmistakable non-production placeholder", () => {
  assert(TEST_PAYMENT_QR.includes("TEST ONLY"));
  assert(TEST_PAYMENT_QR.includes("DO NOT PAY"));
  assert(!TEST_PAYMENT_QR.includes(PRODUCTION_ENV_ID));
  const setting = getSeedDocuments().systemSettings.find((item) => item.key === "thirdPartyPayment");
  assert(setting.value.instructions.includes("请勿真实付款"));
});
test("16 every test product has a visible test marker and V2.1 eligibility", () => {
  const products = getSeedDocuments().products;
  assert(products.every((item) => item.name.startsWith("【测试】")));
  const packages = products.filter((item) => item.productType === "PACKAGE");
  const nonPackages = products.filter((item) => item.productType !== "PACKAGE");
  assert(packages.every((item) => item.rewardConfig.directEligible && item.rewardConfig.cityEligible && item.rewardConfig.provinceEligible));
  assert(nonPackages.every((item) => !item.rewardConfig.directEligible && !item.rewardConfig.cityEligible && !item.rewardConfig.provinceEligible));
  assert(products.every((item) => item.performanceConfig.teamPerformanceEligible && item.performanceConfig.agentUpgradeEligible));
});
test("17 every seeded payment transaction uses TEST_TX_", () => {
  const claims = getSeedDocuments().paymentTransactionClaims;
  assert(claims.length > 0);
  assert(claims.every((item) => item.normalizedTransactionNo.startsWith("TEST_TX_")));
});
test("18 reset is forbidden in production", async () => {
  await assert.rejects(() => resetTestData({ db: new MemoryDb(), envId: PRODUCTION_ENV_ID, confirmation: RESET_CONFIRMATION }), (error) => error.code === "PRODUCTION_ENVIRONMENT_FORBIDDEN");
});
test("19 reset requires the exact confirmation phrase", async () => {
  await assert.rejects(() => resetTestData({ db: new MemoryDb(), envId: TEST_ENV_ID, confirmation: "force=true" }), (error) => error.code === "RESET_CONFIRMATION_REQUIRED");
});
test("20 reset removes only marked seed documents", async () => {
  const db = new MemoryDb();
  await prepareStructure({ db, envId: TEST_ENV_ID });
  await seedTestData({ db, envId: TEST_ENV_ID, confirmation: SEED_CONFIRMATION });
  db.collections.get("users").set("REAL_TEST_LOGIN_USER", { _id: "REAL_TEST_LOGIN_USER", openid: "wx-test-login-openid" });
  const result = await resetTestData({ db, envId: TEST_ENV_ID, confirmation: RESET_CONFIRMATION });
  assert(result.removed > 0);
  assert(db.collections.get("users").has("REAL_TEST_LOGIN_USER"));
  for (const map of db.collections.values()) assert.strictEqual([...map.values()].some((item) => item.seedNamespace === SEED_NAMESPACE), false);
});
test("21 initializer exposes no force bypass and ignores caller-supplied env fields", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../cloudfunctions/initTestEnvironment/index.js"), "utf8");
  assert(!/force\s*[=:]/i.test(source));
  assert(!/event\.(env|envId|environment)/.test(source));
  assert(!source.includes("process.env.CLOUDBASE_ENV_ID"));
  assert(source.includes("resolveRuntimeEnvironment"));
});
test("22 old initializer and V2.1 calculation modules remain independent", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../cloudfunctions/initTestEnvironment/index.js"), "utf8");
  assert(!source.includes("initDatabase"));
  assert(!source.includes("reward-calculator"));
  assert(!source.includes("performance.js"));
  assert.strictEqual(fs.existsSync(path.join(__dirname, "../../TEST_ENV_INDEX_CHECKLIST.md")), true);
});
test("23 context.environment JSON is never treated as an environment id", () => {
  const rawEnvironment = JSON.stringify({ SCF_NAMESPACE: TEST_ENV_ID, TENCENTCLOUD_SECRETID: "redacted-test" });
  const result = resolveRuntimeEnvironment({ runtimeContext: { environment: rawEnvironment } });
  assert.strictEqual(result.resolvedEnvId, "");
  assert.strictEqual(result.source, "unresolved");
  assert.strictEqual(JSON.stringify(result).includes(rawEnvironment), false);
});
test("24 context.environment containing TEST_ENV still cannot pass exact allowlist", async () => {
  const diagnostic = resolveRuntimeEnvironment({ runtimeContext: { environment: `prefix:${TEST_ENV_ID}:suffix` } });
  await assert.rejects(
    () => executeAction({ action: "diagnoseEnvironment", diagnostic, getDatabase: () => { throw new Error("database called"); } }),
    (error) => error.code === "CLOUD_ENVIRONMENT_NOT_DETECTED"
  );
});
test("25 SCF_NAMESPACE exact TEST environment is allowed", async () => {
  const diagnostic = resolveRuntimeEnvironment({ processEnv: { SCF_NAMESPACE: TEST_ENV_ID } });
  const result = await executeAction({ action: "diagnoseEnvironment", diagnostic, getDatabase: () => { throw new Error("database called"); } });
  assert.deepStrictEqual(result, {
    resolvedEnvId: TEST_ENV_ID,
    isAllowedTestEnvironment: true,
    source: "SCF_NAMESPACE",
    functionName: "initTestEnvironment"
  });
});
test("26 SCF_NAMESPACE exact production environment is rejected", async () => {
  const diagnostic = resolveRuntimeEnvironment({ processEnv: { SCF_NAMESPACE: PRODUCTION_ENV_ID } });
  await assert.rejects(
    () => executeAction({ action: "diagnoseEnvironment", diagnostic, getDatabase: () => { throw new Error("database called"); } }),
    (error) => error.code === "PRODUCTION_ENVIRONMENT_FORBIDDEN"
  );
});
test("27 TCB_ENV exact TEST environment has highest priority", async () => {
  const diagnostic = resolveRuntimeEnvironment({
    processEnv: { TCB_ENV: TEST_ENV_ID, SCF_NAMESPACE: PRODUCTION_ENV_ID },
    runtimeContext: { namespace: PRODUCTION_ENV_ID }
  });
  const result = await executeAction({ action: "diagnoseEnvironment", diagnostic, getDatabase: () => { throw new Error("database called"); } });
  assert.strictEqual(result.resolvedEnvId, TEST_ENV_ID);
  assert.strictEqual(result.source, "TCB_ENV");
});
test("28 garbage JSON in TCB_ENV is rejected when no valid namespace exists", async () => {
  const diagnostic = resolveRuntimeEnvironment({ processEnv: { TCB_ENV: JSON.stringify({ namespace: TEST_ENV_ID }) } });
  assert.strictEqual(diagnostic.resolvedEnvId, "");
  assert.strictEqual(diagnostic.candidateRejected, true);
  await assert.rejects(
    () => executeAction({ action: "diagnoseEnvironment", diagnostic, getDatabase: () => { throw new Error("database called"); } }),
    (error) => error.code === "TEST_ENVIRONMENT_NOT_ALLOWED"
  );
});
test("29 official parsed context accepts only its exact namespace", () => {
  const accepted = resolveRuntimeEnvironment({ parsedContext: { namespace: TEST_ENV_ID, environ: "not-read" } });
  const rejected = resolveRuntimeEnvironment({ parsedContext: { namespace: `prefix-${TEST_ENV_ID}`, environ: "not-read" } });
  assert.strictEqual(accepted.source, "parseContext.namespace");
  assert.strictEqual(accepted.resolvedEnvId, TEST_ENV_ID);
  assert.strictEqual(rejected.resolvedEnvId, "");
  assert.strictEqual(JSON.stringify(accepted).includes("not-read"), false);
});
test("30 diagnose result contains no temporary credential fields", async () => {
  const diagnostic = resolveRuntimeEnvironment({
    processEnv: {
      SCF_NAMESPACE: TEST_ENV_ID,
      TENCENTCLOUD_SECRETID: "synthetic-id",
      TENCENTCLOUD_SECRETKEY: "synthetic-key",
      TENCENTCLOUD_SESSIONTOKEN: "synthetic-token"
    }
  });
  const result = await executeAction({ action: "diagnoseEnvironment", diagnostic, getDatabase: () => { throw new Error("database called"); } });
  const serialized = JSON.stringify(result).toUpperCase();
  assert.strictEqual(serialized.includes("SECRETID"), false);
  assert.strictEqual(serialized.includes("SECRETKEY"), false);
  assert.strictEqual(serialized.includes("SESSIONTOKEN"), false);
  assert.strictEqual(serialized.includes("SYNTHETIC-"), false);
});
test("31 diagnostic log never prints raw environment or environ", () => {
  const rawEnvironment = JSON.stringify({ SCF_NAMESPACE: TEST_ENV_ID, TENCENTCLOUD_SECRETKEY: "synthetic-key" });
  const diagnostic = resolveRuntimeEnvironment({ runtimeContext: { environment: rawEnvironment }, processEnv: { SCF_NAMESPACE: TEST_ENV_ID } });
  const originalLog = console.log;
  const entries = [];
  console.log = (...args) => entries.push(args);
  try { logEnvironmentDiagnostic(diagnostic); } finally { console.log = originalLog; }
  const serialized = JSON.stringify(entries).toUpperCase();
  assert.deepStrictEqual(entries, [["[init-test-environment-env]", {
    source: "SCF_NAMESPACE",
    environment: "TEST",
    functionName: "initTestEnvironment"
  }]]);
  assert.strictEqual(serialized.includes("SYNTHETIC-KEY"), false);
  assert.strictEqual(serialized.includes("SECRETKEY"), false);
  assert.strictEqual(serialized.includes(TEST_ENV_ID.toUpperCase()), false);
});
test("32 forged event envId cannot bypass runtime allowlist", async () => {
  const diagnostic = resolveRuntimeEnvironment({ event: { envId: TEST_ENV_ID, environment: TEST_ENV_ID } });
  let databaseCalled = false;
  await assert.rejects(
    () => executeAction({ action: "prepareStructure", diagnostic, getDatabase: () => { databaseCalled = true; return new MemoryDb(); } }),
    (error) => error.code === "CLOUD_ENVIRONMENT_NOT_DETECTED"
  );
  assert.strictEqual(databaseCalled, false);
});
test("33 allowlisted runtime still rejects quarantined maintenance before database access", async () => {
  const diagnostic = resolveRuntimeEnvironment({ runtimeContext: { namespace: TEST_ENV_ID } });
  let databaseCalled = false;
  await assert.rejects(() => executeAction({
    action: "prepareStructure", diagnostic,
    getDatabase: () => { databaseCalled = true; return new MemoryDb(); }
  }), (error) => error.code === "TEST_MAINTENANCE_DISABLED");
  assert.strictEqual(databaseCalled, false);
});

(async () => {
  let passed = 0;
  for (const item of tests) {
    try { await item.fn(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}`); console.error(error); }
  }
  console.log(`Test environment initializer tests: ${passed}/${tests.length} PASS`);
  if (passed !== tests.length) process.exitCode = 1;
})();
