const assert = require("assert");
const {
  CREATE_SETTLEMENT_REWARD_CONFIRMATION,
  PRODUCTION_ENV_ID,
  REMOVE_SETTLEMENT_REWARD_CONFIRMATION,
  TEST_ENV_ID
} = require("../../cloudfunctions/initTestEnvironment/lib/constants");
const { executeAction } = require("../../cloudfunctions/initTestEnvironment/lib/actions");
const {
  createSettlementTestReward,
  ledgerIdentity,
  removeSettlementTestReward
} = require("../../cloudfunctions/initTestEnvironment/lib/settlement-test-reward");

function clone(value) { return structuredClone(value); }
function match(item, query) {
  return Object.entries(query || {}).every(([key, value]) => {
    if (value && value.operator === "gte") return item[key] instanceof Date && item[key] >= value.value;
    return item[key] === value;
  });
}

class MemoryCollection {
  constructor(db, name, query = {}) { this.db = db; this.name = name; this.query = query; this.max = Infinity; }
  where(query) { return new MemoryCollection(this.db, this.name, query); }
  limit(value) { this.max = value; return this; }
  doc(id) { return new MemoryDocument(this.db, this.name, id); }
  async get() { return { data: [...this.db.map(this.name).values()].filter((item) => match(item, this.query)).slice(0, this.max).map(clone) }; }
  async add({ data }) {
    const map = this.db.map(this.name);
    const id = data._id || `AUTO_${++this.db.sequence}`;
    if (map.has(id)) { const error = new Error("duplicate"); error.code = "DUPLICATE_KEY"; throw error; }
    map.set(id, clone(Object.assign({}, data, { _id: id })));
    this.db.history.push({ operation: "add", collection: this.name, data: clone(data) });
    return { _id: id };
  }
}

class MemoryDocument {
  constructor(db, name, id) { this.db = db; this.name = name; this.id = id; }
  async update({ data }) {
    const map = this.db.map(this.name);
    if (!map.has(this.id)) throw new Error("document not found");
    map.set(this.id, clone(Object.assign({}, map.get(this.id), data)));
    this.db.history.push({ operation: "update", collection: this.name, id: this.id, data: clone(data) });
    return { stats: { updated: 1 } };
  }
  async remove() {
    const removed = this.db.map(this.name).delete(this.id);
    return { stats: { removed: removed ? 1 : 0 } };
  }
}

class MemoryDb {
  constructor() {
    this.collections = new Map(); this.sequence = 0; this.history = []; this.clock = 0;
    this.command = { gte: (value) => ({ operator: "gte", value }) };
  }
  map(name) { if (!this.collections.has(name)) this.collections.set(name, new Map()); return this.collections.get(name); }
  collection(name) { return new MemoryCollection(this, name); }
  serverDate() { this.clock += 1; return new Date(Date.UTC(2026, 8, 3, 0, 0, 0, this.clock)); }
  async runTransaction(callback) { return { result: await callback(this) }; }
  insert(name, document) { this.map(name).set(document._id, clone(document)); }
  list(name) { return [...this.map(name).values()].map(clone); }
}

function createDb() {
  const db = new MemoryDb();
  db.insert("users", { _id: "REAL_TEST_USER", openid: "REAL_TEST_OPENID" });
  db.insert("systemSettings", { _id: "SETTING_OPENIDS", key: "adminOpenids", value: ["TEST_ADMIN_OPENID"] });
  db.insert("systemSettings", { _id: "SETTING_UIDS", key: "adminUids", value: ["TEST_ADMIN_UID"] });
  for (const name of ["rewardLedgers", "wallets", "walletRecords", "withdrawRequests"]) db.map(name);
  return db;
}

function createOptions(db, overrides = {}) {
  return Object.assign({
    action: "createSettlementTestReward",
    confirmation: CREATE_SETTLEMENT_REWARD_CONFIRMATION,
    userId: "REAL_TEST_USER",
    amountFen: 199980,
    diagnostic: { resolvedEnvId: TEST_ENV_ID, source: "SCF_NAMESPACE", functionName: "initTestEnvironment" },
    getDatabase: () => db,
    getIdentity: () => ({ openId: "TEST_ADMIN_OPENID", uid: "" })
  }, overrides);
}

async function create(db, overrides = {}) {
  return createSettlementTestReward(Object.assign({
    db,
    envId: TEST_ENV_ID,
    confirmation: CREATE_SETTLEMENT_REWARD_CONFIRMATION,
    userId: "REAL_TEST_USER",
    amountFen: 199980
  }, overrides));
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function count(db, name) { return db.list(name).length; }

test("1 unrelated environment is rejected", async () => {
  await assert.rejects(() => create(createDb(), { envId: "another-environment" }), (error) => error.code === "TEST_ENVIRONMENT_NOT_ALLOWED");
});
test("2 production environment is hard rejected", async () => {
  await assert.rejects(() => create(createDb(), { envId: PRODUCTION_ENV_ID }), (error) => error.code === "PRODUCTION_ENVIRONMENT_FORBIDDEN");
});
test("3 incorrect confirmation is rejected", async () => {
  await assert.rejects(() => create(createDb(), { confirmation: "force=true" }), (error) => error.code === "SETTLEMENT_TEST_REWARD_CONFIRMATION_REQUIRED");
});
test("4 non administrator is rejected", async () => {
  const db = createDb();
  await assert.rejects(
    () => executeAction(createOptions(db, { getIdentity: () => ({ openId: "NOT_ADMIN", uid: "" }) })),
    (error) => error.code === "ADMIN_REQUIRED"
  );
  assert.strictEqual(count(db, "rewardLedgers"), 0);
});
test("5 missing user is rejected", async () => {
  await assert.rejects(() => create(createDb(), { userId: "MISSING_USER" }), (error) => error.code === "USER_NOT_FOUND");
});
test("6 zero or negative amount is rejected", async () => {
  await assert.rejects(() => create(createDb(), { amountFen: 0 }), (error) => error.code === "INVALID_SETTLEMENT_TEST_AMOUNT");
  await assert.rejects(() => create(createDb(), { amountFen: -1 }), (error) => error.code === "INVALID_SETTLEMENT_TEST_AMOUNT");
});
test("7 amount above the TEST cap is rejected", async () => {
  await assert.rejects(() => create(createDb(), { amountFen: 1000001 }), (error) => error.code === "SETTLEMENT_TEST_AMOUNT_TOO_LARGE");
});
test("8 first creation succeeds through the admin action", async () => {
  const db = createDb();
  const result = await executeAction(createOptions(db));
  assert.strictEqual(result.created, true);
  assert.strictEqual(result.ledger.status, "SETTLED");
  assert.strictEqual(db.history.find((entry) => entry.collection === "rewardLedgers" && entry.operation === "add").data.status, "PENDING");
});
test("9 reward ledger has the required TEST semantics and amount", async () => {
  const db = createDb(); await create(db);
  const ledger = db.list("rewardLedgers")[0];
  assert.deepStrictEqual({ amountFen: ledger.amountFen, type: ledger.rewardType, namespace: ledger.seedNamespace, pendingWasSettled: ledger.status },
    { amountFen: 199980, type: "TEST_SETTLEMENT_REWARD", namespace: "SETTLEMENT_TEST", pendingWasSettled: "SETTLED" });
  assert.strictEqual(ledger.idempotencyKey, "TEST:SETTLEMENT:REAL_TEST_USER:V1");
  assert.strictEqual(ledger.isTestData, true);
});
test("10 wallet available amount increases through formal settlement", async () => {
  const db = createDb(); await create(db);
  assert.strictEqual(db.list("wallets")[0].availableBalanceFen, 199980);
});
test("11 wallet record is the formal reward settlement record", async () => {
  const db = createDb(); await create(db);
  const ledger = db.list("rewardLedgers")[0];
  const record = db.list("walletRecords")[0];
  assert.strictEqual(record.idempotencyKey, `SETTLE_REWARD:${ledger._id}`);
  assert.strictEqual(record.recordType, "REWARD_SETTLE");
  assert.strictEqual(record.amountFen, 199980);
});
test("12 repeated creation is idempotent and does not add balance", async () => {
  const db = createDb(); await create(db); const second = await create(db);
  assert.strictEqual(second.idempotent, true);
  assert.strictEqual(count(db, "rewardLedgers"), 1);
  assert.strictEqual(count(db, "walletRecords"), 1);
  assert.strictEqual(db.list("wallets")[0].availableBalanceFen, 199980);
});
test("13 direct reward sequences are untouched", async () => {
  const db = createDb(); db.insert("directRewardSequences", { _id: "KEEP", directEligibleOrderCount: 5 });
  const before = db.list("directRewardSequences"); await create(db);
  assert.deepStrictEqual(db.list("directRewardSequences"), before);
});
test("14 performance records are untouched", async () => {
  const db = createDb(); db.insert("performanceRecords", { _id: "KEEP", orderId: "KEEP" });
  const before = db.list("performanceRecords"); await create(db);
  assert.deepStrictEqual(db.list("performanceRecords"), before);
});
test("15 referral relations are untouched", async () => {
  const db = createDb(); db.insert("referralRelations", { _id: "KEEP", userId: "KEEP" });
  const before = db.list("referralRelations"); await create(db);
  assert.deepStrictEqual(db.list("referralRelations"), before);
});
test("16 reward can be atomically removed before any settlement request", async () => {
  const db = createDb(); await create(db);
  const result = await removeSettlementTestReward({ db, envId: TEST_ENV_ID, confirmation: REMOVE_SETTLEMENT_REWARD_CONFIRMATION, userId: "REAL_TEST_USER" });
  assert.strictEqual(result.removed, true);
  assert.strictEqual(count(db, "rewardLedgers"), 0);
  assert.strictEqual(count(db, "walletRecords"), 0);
  assert.strictEqual(db.list("wallets")[0].availableBalanceFen, 0);
});
test("17 removal is forbidden after a later settlement request exists", async () => {
  const db = createDb(); await create(db);
  db.insert("withdrawRequests", { _id: "REQUEST", userId: "REAL_TEST_USER", amountFen: 10000, status: "PENDING", createdAt: new Date("2026-09-04T00:00:00.000Z") });
  await assert.rejects(
    () => executeAction(createOptions(db, {
      action: "removeSettlementTestReward",
      confirmation: REMOVE_SETTLEMENT_REWARD_CONFIRMATION,
      amountFen: undefined
    })),
    (error) => error.code === "SETTLEMENT_TEST_REWARD_IN_WITHDRAWAL_FLOW"
  );
  assert.strictEqual(count(db, "rewardLedgers"), 1);
  assert.strictEqual(db.list("wallets")[0].availableBalanceFen, 199980);
});
test("18 REJECT_FLOW_V1 creates an independent reward", async () => {
  const db = createDb(); const result = await executeAction(createOptions(db, { scenarioKey: "REJECT_FLOW_V1" }));
  assert.strictEqual(result.created, true);
  assert.strictEqual(result.scenarioKey, "REJECT_FLOW_V1");
  assert.strictEqual(db.list("rewardLedgers")[0].idempotencyKey, "TEST:SETTLEMENT:REAL_TEST_USER:REJECT_FLOW_V1");
});
test("19 invalid or explicitly blank scenario is rejected", async () => {
  for (const scenarioKey of ["REJECT FLOW", "REJECT/FLOW", "中文", "", "   ", "lowercase"]) {
    await assert.rejects(() => create(createDb(), { scenarioKey }), (error) => error.code === "INVALID_SETTLEMENT_TEST_SCENARIO");
  }
});
test("20 missing scenario remains compatible with V1", async () => {
  const db = createDb(); await create(db);
  const ledger = db.list("rewardLedgers")[0];
  assert.strictEqual(ledger.idempotencyKey, "TEST:SETTLEMENT:REAL_TEST_USER:V1");
  assert.strictEqual(ledger.testScenarioKey, "V1");
});
test("21 same user and same scenario remains idempotent", async () => {
  const db = createDb(); await create(db, { scenarioKey: "REJECT_FLOW_V1" });
  const result = await create(db, { scenarioKey: "REJECT_FLOW_V1" });
  assert.strictEqual(result.idempotent, true);
  assert.strictEqual(count(db, "rewardLedgers"), 1);
  assert.strictEqual(count(db, "walletRecords"), 1);
  assert.strictEqual(db.list("wallets")[0].availableBalanceFen, 199980);
});
test("22 NORMAL and REJECT scenarios create separate ledgers and wallet records", async () => {
  const db = createDb();
  await create(db, { scenarioKey: "NORMAL_FLOW_V1" });
  await create(db, { scenarioKey: "REJECT_FLOW_V1" });
  assert.deepStrictEqual(db.list("rewardLedgers").map((item) => item.testScenarioKey).sort(), ["NORMAL_FLOW_V1", "REJECT_FLOW_V1"]);
  assert.strictEqual(count(db, "walletRecords"), 2);
  assert.strictEqual(db.list("wallets")[0].availableBalanceFen, 399960);
});
test("23 historical V1 without testScenarioKey is not regenerated", async () => {
  const db = createDb(); await create(db);
  const identity = ledgerIdentity("REAL_TEST_USER");
  delete db.map("rewardLedgers").get(identity.ledgerId).testScenarioKey;
  const result = await create(db);
  assert.strictEqual(result.idempotent, true);
  assert.strictEqual(count(db, "rewardLedgers"), 1);
  assert.strictEqual(count(db, "walletRecords"), 1);
});
test("24 remove targets only the selected scenario", async () => {
  const db = createDb();
  await create(db, { scenarioKey: "NORMAL_FLOW_V1" });
  await create(db, { scenarioKey: "REJECT_FLOW_V1" });
  await removeSettlementTestReward({ db, envId: TEST_ENV_ID, confirmation: REMOVE_SETTLEMENT_REWARD_CONFIRMATION, userId: "REAL_TEST_USER", scenarioKey: "REJECT_FLOW_V1" });
  assert.deepStrictEqual(db.list("rewardLedgers").map((item) => item.testScenarioKey), ["NORMAL_FLOW_V1"]);
  assert.strictEqual(count(db, "walletRecords"), 1);
  assert.strictEqual(db.list("wallets")[0].availableBalanceFen, 199980);
});
test("25 an older completed withdrawal does not block cleanup of a later scenario", async () => {
  const db = createDb();
  db.insert("withdrawRequests", { _id: "OLD_PAID", userId: "REAL_TEST_USER", status: "PAID", createdAt: new Date("2026-09-01T00:00:00.000Z") });
  await create(db, { scenarioKey: "REJECT_FLOW_V1" });
  const result = await removeSettlementTestReward({ db, envId: TEST_ENV_ID, confirmation: REMOVE_SETTLEMENT_REWARD_CONFIRMATION, userId: "REAL_TEST_USER", scenarioKey: "REJECT_FLOW_V1" });
  assert.strictEqual(result.removed, true);
  assert.strictEqual(count(db, "withdrawRequests"), 1);
});

(async () => {
  let passed = 0;
  for (const item of tests) {
    try { await item.fn(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}`); console.error(error); }
  }
  console.log(`Settlement TEST reward tests: ${passed}/${tests.length} PASS`);
  if (passed !== tests.length) process.exitCode = 1;
})();
