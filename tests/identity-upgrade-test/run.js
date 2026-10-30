const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { executeAction } = require("../../cloudfunctions/initTestEnvironment/lib/actions");
const { PREPARE_UPGRADE_CONFIRMATION, PRODUCTION_ENV_ID, TEST_ENV_ID } = require("../../cloudfunctions/initTestEnvironment/lib/constants");
const { INVITE_CODES, SCENARIOS, fixtureUserIds, retryableTransactionReason } = require("../../cloudfunctions/initTestEnvironment/lib/upgrade-test-scenario");
const { evaluateIdentityUpgrade, recordPerformanceIfNeeded } = require("../../cloudfunctions/shared/performance");

const ROOT = path.resolve(__dirname, "..", "..");
function clone(value) { if (value instanceof Date) return new Date(value); if (Array.isArray(value)) return value.map(clone); if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])); return value; }
function matches(row, query) { return Object.entries(query || {}).every(([key, value]) => row[key] === value); }
function applyUpdate(row, data) { const next = Object.assign({}, row); for (const [key, value] of Object.entries(data || {})) next[key] = clone(value && value.__set ? value.value : value); return next; }
class Query {
  constructor(db, state, name, query = {}) { this.db = db; this.state = state; this.name = name; this.query = query; this.maximum = Infinity; this.offset = 0; }
  where(query) { return new Query(this.db, this.state, this.name, query); }
  limit(value) { this.maximum = value; return this; }
  skip(value) { this.offset = value; return this; }
  orderBy() { return this; }
  async get() { return { data: (this.state[this.name] || []).filter((row) => matches(row, this.query)).slice(this.offset, this.offset + this.maximum).map(clone) }; }
}
class Collection extends Query {
  constructor(db, state, name) { super(db, state, name); }
  doc(id) { return { update: async ({ data }) => { const rows = this.state[this.name] || []; const index = rows.findIndex((row) => row._id === id); if (index < 0) throw new Error(`missing ${this.name}/${id}`); rows[index] = applyUpdate(rows[index], data); } }; }
  async add({ data }) { const rows = this.state[this.name] || (this.state[this.name] = []); if (this.db.failOnceId && data._id === this.db.failOnceId) { this.db.failOnceId = ""; throw new Error("SIMULATED_FIXTURE_WRITE_FAILURE"); } if (data._id && rows.some((row) => row._id === data._id)) throw new Error("DUPLICATE_KEY"); if (this.name === "users" && data.inviteCode && rows.some((row) => row.inviteCode === data.inviteCode)) throw new Error("E11000 duplicate key inviteCode_unique"); if (this.name === "orders" && rows.some((row) => row.openid === data.openid && row.clientRequestId === data.clientRequestId)) throw new Error("E11000 duplicate key openid_clientRequestId_unique"); const id = data._id || `${this.name}_${++this.db.nextId}`; rows.push(Object.assign({ _id: id }, clone(data))); return { _id: id }; }
}
class Db {
  constructor() { this.nextId = 0; this.failOnceId = ""; this.transactionFailures = []; this.transactionAttempts = 0; this.state = Object.fromEntries(["users", "referralRelations", "orders", "performanceRecords", "agentProfiles", "agentLevelRecords", "quarterlyPerformance", "systemSettings", "adminAuditLogs", "rewardLedgers", "wallets", "walletRecords", "withdrawRequests", "directRewardSequences", "replacementRecords"].map((name) => [name, []])); this.state.systemSettings.push({ _id: "ADMIN", key: "adminUids", value: ["TEST_ADMIN_UID"] }); }
  collection(name) { return new Collection(this, this.state, name); }
  get command() { return { set: (value) => ({ __set: true, value: clone(value) }) }; }
  serverDate() { return new Date("2026-09-04T08:00:00.000Z"); }
  async runTransaction(callback) { this.transactionAttempts += 1; const state = clone(this.state); const result = await callback({ collection: (name) => new Collection(this, state, name) }); const failure = this.transactionFailures.length ? this.transactionFailures.shift() : ""; if (failure) { const error = new Error(`ResourceUnavailable.${failure}`); error.code = failure; throw error; } this.state = state; return { result }; }
  rows(name) { return clone(this.state[name] || []); }
}
function options(db, scenarioKey, overrides = {}) { return Object.assign({ action: "prepareUpgradeTestScenario", confirmation: PREPARE_UPGRADE_CONFIRMATION, scenarioKey, diagnostic: { resolvedEnvId: TEST_ENV_ID }, getDatabase: () => db, getIdentity: () => ({ uid: "TEST_ADMIN_UID" }) }, overrides); }
async function run(db, key, overrides) { return executeAction(options(db, key, overrides)); }
async function completeScenario(db, key, overrides) { for (let chunk = 0; chunk < 20; chunk += 1) { const result = await run(db, key, overrides); if (result.scenarioCompleted) return result; } throw new Error("SCENARIO_DID_NOT_COMPLETE"); }
const cache = {};
async function outcome(key) { if (!cache[key]) { const db = new Db(); cache[key] = { db, result: await completeScenario(db, key) }; } return cache[key]; }
function profile(db, id) { return db.rows("agentProfiles").find((item) => item.userId === id); }
function user(db, id) { return db.rows("users").find((item) => item._id === id); }
const tests = []; const test = (name, fn) => tests.push({ name, fn });

test("1 eight distinct qualified direct members remain MEMBER", async () => { const { result } = await outcome("DIRECT_9_V1"); assert.strictEqual(result.thresholdCheck.identityLevel, "MEMBER"); assert.strictEqual(result.thresholdCheck.qualifiedDirectMemberCount, 8); });
test("2 ninth distinct qualified direct member upgrades to DISTRICT", async () => { const { result } = await outcome("DIRECT_9_V1"); assert.strictEqual(result.after.identityLevel, "DISTRICT"); assert.strictEqual(result.after.qualifiedDirectMemberCount, 9); });
test("3 DIRECT orders belong to nine true direct users", async () => { const { db } = await outcome("DIRECT_9_V1"); for (let index = 1; index <= 9; index += 1) assert.strictEqual(user(db, `TEST_UPGRADE_DIRECT_D${index}`).referrerUserId, "TEST_UPGRADE_DIRECT"); });
test("4 non-RECEIVED order is not a valid direct order", async () => { const { db } = await outcome("DIRECT_9_V1"); const before = profile(db, "TEST_UPGRADE_DIRECT").cumulativeUpgradeDirectValidOrderCount; await assert.rejects(() => recordPerformanceIfNeeded({ db, order: { _id: "INVALID", status: "PAID", productType: "PACKAGE", performanceConfigSnapshot: { teamPerformanceEligible: true, agentUpgradeEligible: true } } }), /ORDER_NOT_RECEIVED/); assert.strictEqual(profile(db, "TEST_UPGRADE_DIRECT").cumulativeUpgradeDirectValidOrderCount, before); });
test("5 SINGLE and SPECIAL remain upgrade eligible without duplicating one member", async () => { const { result } = await outcome("TEAM_100K_V1"); assert.strictEqual(result.after.directValidOrderCount, 2); assert.strictEqual(result.after.qualifiedDirectMemberCount, 1); });
test("5a one direct member with nine orders counts as one member", async () => { const { result } = await outcome("SAME_DIRECT_9_ORDERS_V1"); assert.strictEqual(result.after.directValidOrderCount, 9); assert.strictEqual(result.after.qualifiedDirectMemberCount, 1); assert.strictEqual(result.after.identityLevel, "MEMBER"); });
test("5b duplicate orders do not raise the eight-member threshold", async () => { const { result } = await outcome("DIRECT_9_V1"); assert.strictEqual(result.thresholdCheck.directValidOrderCount, 11); assert.strictEqual(result.thresholdCheck.qualifiedDirectMemberCount, 8); });
test("6 TEAM below 100k remains MEMBER", async () => { const { result } = await outcome("TEAM_100K_V1"); assert.strictEqual(result.thresholdCheck.teamPerformanceFen, 9999999); assert.strictEqual(result.thresholdCheck.identityLevel, "MEMBER"); });
test("7 TEAM at 100k upgrades to DISTRICT", async () => { const { result } = await outcome("TEAM_100K_V1"); assert.strictEqual(result.after.teamPerformanceFen, 10000000); assert.strictEqual(result.after.identityLevel, "DISTRICT"); });
test("8 DISTRICT below one million remains DISTRICT", async () => { const { result } = await outcome("DISTRICT_TO_CITY_V1"); assert.strictEqual(result.thresholdCheck.teamPerformanceFen, 99999999); assert.strictEqual(result.thresholdCheck.identityLevel, "DISTRICT"); });
test("9 DISTRICT at one million upgrades to CITY", async () => { const { result } = await outcome("DISTRICT_TO_CITY_V1"); assert.strictEqual(result.after.teamPerformanceFen, 100000000); assert.strictEqual(result.after.identityLevel, "CITY"); });
test("10 CITY with only two direct CITY plus remains CITY", async () => { const { result } = await outcome("CITY_TO_PROVINCE_V1"); assert.strictEqual(result.thresholdCheck.directCityAgentCount, 2); assert.strictEqual(result.thresholdCheck.identityLevel, "CITY"); });
test("11 third direct CITY plus upgrades to PROVINCE", async () => { const { result } = await outcome("CITY_TO_PROVINCE_V1"); assert.strictEqual(result.after.directCityAgentCount, 3); assert.strictEqual(result.after.identityLevel, "PROVINCE"); });
test("12 non-direct CITY is not counted", async () => { const { db } = await outcome("CITY_TO_PROVINCE_V1"); assert.strictEqual(user(db, "TEST_UPGRADE_CITY_NON_DIRECT").referrerUserId, "TEST_UPGRADE_CITY_CHILD_1"); assert.strictEqual(profile(db, "TEST_UPGRADE_PROVINCE").directCityAgentCount, 3); });
test("13 direct DISTRICT is not counted as CITY plus", async () => { const { db } = await outcome("CITY_TO_PROVINCE_V1"); assert.strictEqual(profile(db, "TEST_UPGRADE_CITY_CHILD_DISTRICT").identityLevel, "DISTRICT"); assert.strictEqual(profile(db, "TEST_UPGRADE_PROVINCE").directCityAgentCount, 3); });
test("14 inactive direct CITY is excluded", async () => { const { db } = await outcome("CITY_TO_PROVINCE_V1"); assert.strictEqual(user(db, "TEST_UPGRADE_CITY_CHILD_INACTIVE").participantStatus, "INACTIVE"); assert.strictEqual(profile(db, "TEST_UPGRADE_PROVINCE").directCityAgentCount, 3); });
test("15 MEMBER cannot become CITY in one evaluation", async () => { const { result } = await outcome("NO_SKIP_V1"); assert.strictEqual(result.before.identityLevel, "MEMBER"); assert.strictEqual(result.after.identityLevel, "DISTRICT"); });
test("16 MEMBER cannot become PROVINCE in one evaluation", async () => { const { result } = await outcome("NO_SKIP_V1"); assert.notStrictEqual(result.after.identityLevel, "PROVINCE"); });
test("17 DISTRICT cannot become PROVINCE in one evaluation", async () => { const { result } = await outcome("DISTRICT_TO_CITY_V1"); assert.strictEqual(result.after.identityLevel, "CITY"); });
test("18 inactive qualified user completes as an explicit no-op", async () => { const { result } = await outcome("INACTIVE_NO_UPGRADE_V1"); assert.strictEqual(result.after.identityLevel, "MEMBER"); assert.strictEqual(result.after.settlementLevel, "MEMBER"); assert.strictEqual(result.trigger, "INACTIVE_BLOCK"); assert.strictEqual(result.scenarioCompleted, true); assert.strictEqual(result.alreadyProcessed, false); assert.strictEqual(result.upgradeRecordIds.length, 0); });
test("19 permanent identity never downgrades", async () => { const { db } = await outcome("CITY_TO_PROVINCE_V1"); await evaluateIdentityUpgrade({ db, userId: "TEST_UPGRADE_PROVINCE" }); assert.strictEqual(profile(db, "TEST_UPGRADE_PROVINCE").identityLevel, "PROVINCE"); });
test("20 settlement level remains an independent quarterly result", async () => { const direct = (await outcome("DIRECT_9_V1")).result; const province = (await outcome("CITY_TO_PROVINCE_V1")).result; assert.strictEqual(direct.after.identityLevel, "DISTRICT"); assert.strictEqual(direct.after.settlementLevel, "MEMBER"); assert.strictEqual(province.after.identityLevel, "PROVINCE"); assert.strictEqual(province.after.settlementLevel, "MEMBER"); });
test("21 one transition writes one level record", async () => { const { result } = await outcome("NO_SKIP_V1"); assert.strictEqual(result.upgradeRecordIds.length, 1); });
test("22 repeated scenario is idempotent", async () => { const { db, result } = await outcome("DIRECT_9_V1"); const second = await run(db, "DIRECT_9_V1"); assert.strictEqual(result.alreadyProcessed, false); assert.strictEqual(second.alreadyProcessed, true); assert.deepStrictEqual(second.upgradeRecordIds, result.upgradeRecordIds); });
test("23 repeated scenario creates no duplicate orders", async () => { const { db } = await outcome("DIRECT_9_V1"); const before = db.rows("orders").length; await run(db, "DIRECT_9_V1"); assert.strictEqual(db.rows("orders").length, before); });
test("24 repeated scenario creates no duplicate performance", async () => { const { db } = await outcome("TEAM_100K_V1"); const before = db.rows("performanceRecords").length; await run(db, "TEAM_100K_V1"); assert.strictEqual(db.rows("performanceRecords").length, before); });
test("25 production environment is rejected", async () => { await assert.rejects(() => run(new Db(), "DIRECT_9_V1", { diagnostic: { resolvedEnvId: PRODUCTION_ENV_ID } }), (error) => error.code === "PRODUCTION_ENVIRONMENT_FORBIDDEN"); });
test("26 non-admin is rejected", async () => { await assert.rejects(() => run(new Db(), "DIRECT_9_V1", { getIdentity: () => ({ uid: "OTHER" }) }), (error) => error.code === "ADMIN_REQUIRED"); });
test("27 exact confirmation is required", async () => { await assert.rejects(() => run(new Db(), "DIRECT_9_V1", { confirmation: "WRONG" }), (error) => error.code === "UPGRADE_TEST_CONFIRMATION_REQUIRED"); });
test("28 upgrade fixtures never use replacement ids", async () => { const { db } = await outcome("DIRECT_9_V1"); assert.strictEqual(db.rows("users").some((item) => /^TEST_REPL_/.test(item._id)), false); });
test("29 upgrade scenarios create no rewards or wallets", async () => { const { db } = await outcome("TEAM_100K_V1"); assert.strictEqual(db.rows("rewardLedgers").length, 0); assert.strictEqual(db.rows("wallets").length, 0); });
test("30 Admin Web production remains protected", () => { const page = fs.readFileSync(path.join(ROOT, "admin-web/src/views/TestToolsPage.vue"), "utf8"); const policy = fs.readFileSync(path.join(ROOT, "admin-web/src/config/test-tools-policy.js"), "utf8"); assert.match(page, /身份晋级验证/); assert.match(policy, /environment\.environmentName === "test"/); });
test("31 users identity projection is synchronized", async () => { const { db } = await outcome("NO_SKIP_V1"); assert.strictEqual(user(db, "TEST_UPGRADE_NOSKIP").identityLevel, "DISTRICT"); });
test("32 agentProfiles remains the canonical identity source", async () => { const { db } = await outcome("NO_SKIP_V1"); assert.strictEqual(profile(db, "TEST_UPGRADE_NOSKIP").identityLevel, "DISTRICT"); });
test("33 level record retains before after and reason", async () => { const { db } = await outcome("NO_SKIP_V1"); const row = db.rows("agentLevelRecords")[0]; assert.strictEqual(row.fromLevel, "MEMBER"); assert.strictEqual(row.toLevel, "DISTRICT"); assert.ok(row.reasonType); });
test("34 automatic upgrades do not invent admin audit events", async () => { const { db } = await outcome("NO_SKIP_V1"); assert.strictEqual(db.rows("adminAuditLogs").length, 0); });
test("35 every fixture is isolated by namespace", async () => { const { db } = await outcome("DIRECT_9_V1"); for (const name of ["users", "referralRelations", "orders", "performanceRecords", "agentProfiles"]) assert.ok(db.rows(name).every((item) => item.seedNamespace === "UPGRADE_TEST")); });
test("36 TEST service action contains no identity or environment override", () => { const service = fs.readFileSync(path.join(ROOT, "admin-web/src/services/test-tools.js"), "utf8"); const start = service.indexOf("export function prepareUpgradeTestScenario"); const block = service.slice(start); assert.match(block, /action: "prepareUpgradeTestScenario"/); assert.doesNotMatch(block, /adminUid|openid|isAdmin|force|envId/); });
test("37 every UPGRADE_TEST fixture invite code is globally unique", () => { const values = Object.values(INVITE_CODES); assert.strictEqual(new Set(values).size, values.length); values.forEach((value) => assert.match(value, /^[A-Z0-9]{8,12}$/)); });
test("38 SAME_DIRECT root and child have different invite codes", () => { assert.strictEqual(INVITE_CODES.TEST_UPGRADE_SAME_DIRECT_9_ORDERS, "UPGRADESAMED"); assert.notStrictEqual(INVITE_CODES.TEST_UPGRADE_SAME_DIRECT_9_ORDERS, INVITE_CODES.TEST_UPGRADE_SAME_DIRECT_9_ORDERS_D1); });
test("39 all seven scenarios use disjoint declared fixture invite codes", () => { const ids = Object.entries(SCENARIOS).flatMap(([scenarioKey, value]) => fixtureUserIds(Object.assign({ scenarioKey }, value))); assert.strictEqual(new Set(ids.map((id) => INVITE_CODES[id])).size, ids.length); });
test("40 partial fixture initialization resumes without deleting the root", async () => { const db = new Db(); db.failOnceId = "TEST_UPGRADE_SAME_DIRECT_9_ORDERS_D1"; await assert.rejects(() => run(db, "SAME_DIRECT_9_ORDERS_V1"), /SIMULATED_FIXTURE_WRITE_FAILURE/); const rootBefore = user(db, "TEST_UPGRADE_SAME_DIRECT_9_ORDERS"); assert.strictEqual(rootBefore.inviteCode, "UPGRADESAMED"); const result = await completeScenario(db, "SAME_DIRECT_9_ORDERS_V1"); assert.strictEqual(result.after.qualifiedDirectMemberCount, 1); assert.strictEqual(result.after.directValidOrderCount, 9); assert.strictEqual(result.after.identityLevel, "MEMBER"); assert.strictEqual(user(db, "TEST_UPGRADE_SAME_DIRECT_9_ORDERS")._id, rootBefore._id); });
test("41 invite code owned by another user fails with a safe TEST error before writes", async () => { const db = new Db(); db.state.users.push({ _id: "OTHER", inviteCode: INVITE_CODES.TEST_UPGRADE_SAME_DIRECT_9_ORDERS_D1 }); await assert.rejects(() => run(db, "SAME_DIRECT_9_ORDERS_V1"), (error) => error.code === "UPGRADE_TEST_INVITE_CODE_CONFLICT" && /TEST_UPGRADE_SAME_DIRECT_9_ORDERS_D1/.test(error.message)); assert.strictEqual(user(db, "TEST_UPGRADE_SAME_DIRECT_9_ORDERS"), undefined); });
test("42 foreign document at a fixed fixture id is never overwritten", async () => { const db = new Db(); db.state.users.push({ _id: "TEST_UPGRADE_SAME_DIRECT_9_ORDERS", inviteCode: "FOREIGN001", participantStatus: "ACTIVE" }); await assert.rejects(() => run(db, "SAME_DIRECT_9_ORDERS_V1"), (error) => error.code === "UPGRADE_TEST_SCENARIO_CONFLICT"); assert.strictEqual(user(db, "TEST_UPGRADE_SAME_DIRECT_9_ORDERS").inviteCode, "FOREIGN001"); });
test("43 initializer never changes the inviteCode unique index", () => { const code = fs.readFileSync(path.join(ROOT, "cloudfunctions/initTestEnvironment/lib/upgrade-test-scenario.js"), "utf8"); assert.doesNotMatch(code, /dropIndex|deleteIndex|createIndex|inviteCode:\s*["']{2}/); });
test("44 unknown SDK failures are not returned verbatim to Admin Web", () => { const code = fs.readFileSync(path.join(ROOT, "cloudfunctions/initTestEnvironment/index.js"), "utf8"); assert.match(code, /isSafeBusinessError/); assert.match(code, /测试环境工具执行失败，请查看云函数日志/); assert.doesNotMatch(code, /message:\s*String\(error\s*&&\s*error\.message/); });
test("45 SAME_DIRECT creates nine non-empty unique client request ids", async () => { const { db } = await outcome("SAME_DIRECT_9_ORDERS_V1"); const orders = db.rows("orders"); assert.strictEqual(orders.length, 9); assert.ok(orders.every((item) => typeof item.clientRequestId === "string" && item.clientRequestId.length > 0)); assert.strictEqual(new Set(orders.map((item) => item.clientRequestId)).size, 9); });
test("46 SAME_DIRECT first and second orders satisfy the compound unique key", async () => { const { db } = await outcome("SAME_DIRECT_9_ORDERS_V1"); const orders = db.rows("orders"); assert.strictEqual(orders[0].openid, orders[1].openid); assert.notStrictEqual(orders[0].clientRequestId, orders[1].clientRequestId); });
test("47 legacy first order with null client request id is reused and recovery completes", async () => { const db = new Db(); db.failOnceId = "TEST_UPGRADE_ORDER_SAME_DIRECT_9_ORDERS_V1_D1_2"; await assert.rejects(() => run(db, "SAME_DIRECT_9_ORDERS_V1"), /SIMULATED_FIXTURE_WRITE_FAILURE/); const first = db.state.orders.find((item) => item._id === "TEST_UPGRADE_ORDER_SAME_DIRECT_9_ORDERS_V1_D1_1"); first.clientRequestId = null; const result = await completeScenario(db, "SAME_DIRECT_9_ORDERS_V1"); assert.strictEqual(result.after.directValidOrderCount, 9); assert.strictEqual(db.rows("orders").length, 9); assert.strictEqual(db.rows("orders").find((item) => item._id === first._id).clientRequestId, null); });
test("48 arbitrary five-order partial state resumes without duplicates", async () => { const db = new Db(); db.failOnceId = "TEST_UPGRADE_ORDER_SAME_DIRECT_9_ORDERS_V1_D1_6"; await run(db, "SAME_DIRECT_9_ORDERS_V1"); await run(db, "SAME_DIRECT_9_ORDERS_V1"); await assert.rejects(() => run(db, "SAME_DIRECT_9_ORDERS_V1"), /SIMULATED_FIXTURE_WRITE_FAILURE/); assert.strictEqual(db.rows("orders").length, 5); const result = await completeScenario(db, "SAME_DIRECT_9_ORDERS_V1"); assert.strictEqual(result.after.directValidOrderCount, 9); assert.strictEqual(db.rows("orders").length, 9); assert.strictEqual(db.rows("performanceRecords").length, 9); });
test("49 existing matching order and performance are idempotently reused", async () => { const { db } = await outcome("SAME_DIRECT_9_ORDERS_V1"); const beforeOrders = db.rows("orders").length; const beforePerformance = db.rows("performanceRecords").length; await run(db, "SAME_DIRECT_9_ORDERS_V1"); assert.strictEqual(db.rows("orders").length, beforeOrders); assert.strictEqual(db.rows("performanceRecords").length, beforePerformance); });
test("50 foreign order at deterministic id is never overwritten", async () => { const db = new Db(); db.state.orders.push({ _id: "TEST_UPGRADE_ORDER_SAME_DIRECT_9_ORDERS_V1_D1_1", orderNo: "FOREIGN", openid: "OTHER", clientRequestId: "OTHER_REQUEST" }); await assert.rejects(() => run(db, "SAME_DIRECT_9_ORDERS_V1"), (error) => error.code === "UPGRADE_TEST_ORDER_CONFLICT"); assert.strictEqual(db.rows("orders")[0].orderNo, "FOREIGN"); });
test("51 every generated upgrade order has a legal stable compound key", async () => { for (const key of Object.keys(SCENARIOS)) { const { db } = await outcome(key); const seen = new Set(); for (const item of db.rows("orders")) { assert.match(item.clientRequestId, /^UPGRADE_[A-Z0-9_]+$/); assert.ok(item.clientRequestId.length <= 100); const compound = `${item.openid}\n${item.clientRequestId}`; assert.strictEqual(seen.has(compound), false); seen.add(compound); } } });
test("52 formal orders compound unique index remains required", () => { const checklist = fs.readFileSync(path.join(ROOT, "TEST_ENV_INDEX_CHECKLIST.md"), "utf8"); const harness = fs.readFileSync(path.join(ROOT, "cloudfunctions/initTestEnvironment/lib/upgrade-test-scenario.js"), "utf8"); assert.match(checklist, /orders \| COMPOUND UNIQUE \| openid ASC, clientRequestId ASC/); assert.doesNotMatch(harness, /dropIndex|deleteIndex/); });

test("53 TEAM scenario resumes after first order commits and second exhausts retries", async () => {
  const db = new Db();
  const first = await run(db, "TEAM_100K_V1");
  assert.strictEqual(first.scenarioCompleted, false);
  db.transactionFailures = ["TransactionBusy", "TransactionBusy", "TransactionBusy", "TransactionBusy", "TransactionBusy"];
  await assert.rejects(() => run(db, "TEAM_100K_V1"), (error) => error.code === "UPGRADE_TEST_TRANSACTION_RETRYABLE" && error.reason === "TRANSACTION_BUSY" && error.completedOrders === 1);
  assert.strictEqual(db.rows("performanceRecords").length, 1);
  assert.strictEqual(profile(db, "TEST_UPGRADE_TEAM").cumulativeUpgradeDownlinePerformanceFen, 9999999);
  const result = await run(db, "TEAM_100K_V1");
  assert.strictEqual(result.after.teamPerformanceFen, 10000000);
  assert.strictEqual(result.after.identityLevel, "DISTRICT");
});

test("54 TEAM recovery only records the remaining order", async () => {
  const db = new Db();
  await run(db, "TEAM_100K_V1");
  db.transactionFailures = ["TransactionBusy", "TransactionBusy", "TransactionBusy", "TransactionBusy", "TransactionBusy"];
  await assert.rejects(() => run(db, "TEAM_100K_V1"), (error) => error.code === "UPGRADE_TEST_TRANSACTION_RETRYABLE" && error.reason === "TRANSACTION_BUSY");
  const firstRecordId = db.rows("performanceRecords")[0]._id;
  await run(db, "TEAM_100K_V1");
  assert.strictEqual(db.rows("performanceRecords").length, 2);
  assert.strictEqual(db.rows("performanceRecords").filter((item) => item._id === firstRecordId).length, 1);
  assert.strictEqual(db.rows("agentLevelRecords").filter((item) => item.userId === "TEST_UPGRADE_TEAM").length, 1);
});

test("55 TEAM repeated recovery never duplicates profile or quarterly totals", async () => {
  const db = new Db();
  await run(db, "TEAM_100K_V1");
  db.transactionFailures = ["TransactionBusy", "TransactionBusy", "TransactionBusy", "TransactionBusy", "TransactionBusy"];
  await assert.rejects(() => run(db, "TEAM_100K_V1"), (error) => error.code === "UPGRADE_TEST_TRANSACTION_RETRYABLE" && error.reason === "TRANSACTION_BUSY");
  await run(db, "TEAM_100K_V1");
  const before = { profile: profile(db, "TEST_UPGRADE_TEAM"), quarterly: db.rows("quarterlyPerformance"), records: db.rows("performanceRecords") };
  const repeated = await run(db, "TEAM_100K_V1");
  assert.strictEqual(repeated.alreadyProcessed, true);
  assert.deepStrictEqual(profile(db, "TEST_UPGRADE_TEAM"), before.profile);
  assert.deepStrictEqual(db.rows("quarterlyPerformance"), before.quarterly);
  assert.deepStrictEqual(db.rows("performanceRecords"), before.records);
});

test("56 DIRECT first invocation processes only two of twelve orders", async () => {
  const db = new Db(); const result = await run(db, "DIRECT_9_V1");
  assert.strictEqual(result.totalOrders, 12); assert.strictEqual(result.completedOrders, 2); assert.strictEqual(result.remainingOrders, 10); assert.strictEqual(result.scenarioCompleted, false);
  assert.strictEqual(db.rows("performanceRecords").length, 2);
});

test("57 DIRECT chunk progress reaches twelve in strict monotonic steps", async () => {
  const db = new Db(); const progress = []; let result;
  do { result = await run(db, "DIRECT_9_V1"); progress.push(result.completedOrders); } while (!result.scenarioCompleted);
  assert.deepStrictEqual(progress, [2, 4, 6, 8, 10, 12]);
});

test("58 each DIRECT invocation adds at most two completed orders", async () => {
  const db = new Db(); let previous = 0; let result;
  do { result = await run(db, "DIRECT_9_V1"); assert.ok(result.completedOrders - previous <= 2); previous = result.completedOrders; } while (!result.scenarioCompleted);
});

test("59 DIRECT resumes after a chunk fails without duplicating completed work", async () => {
  const db = new Db(); await run(db, "DIRECT_9_V1");
  db.failOnceId = "TEST_UPGRADE_ORDER_DIRECT_9_V1_D3";
  await assert.rejects(() => run(db, "DIRECT_9_V1"), /SIMULATED_FIXTURE_WRITE_FAILURE/);
  assert.strictEqual(db.rows("performanceRecords").length, 2);
  const result = await completeScenario(db, "DIRECT_9_V1");
  assert.strictEqual(result.completedOrders, 12); assert.strictEqual(db.rows("performanceRecords").length, 12);
});

test("60 a fresh caller can continue from persisted DIRECT progress", async () => {
  const db = new Db(); const first = await run(db, "DIRECT_9_V1"); const resumed = await run(db, "DIRECT_9_V1");
  assert.strictEqual(first.completedOrders, 2); assert.strictEqual(resumed.completedOrders, 4); assert.strictEqual(resumed.alreadyProcessed, false);
});

test("61 DIRECT threshold snapshot remains MEMBER before the ninth distinct member", async () => {
  const db = new Db(); const result = await completeScenario(db, "DIRECT_9_V1");
  assert.strictEqual(result.thresholdCheck.qualifiedDirectMemberCount, 8); assert.strictEqual(result.thresholdCheck.directValidOrderCount, 11); assert.strictEqual(result.thresholdCheck.identityLevel, "MEMBER");
  assert.strictEqual(result.after.qualifiedDirectMemberCount, 9); assert.strictEqual(result.after.directValidOrderCount, 12); assert.strictEqual(result.after.identityLevel, "DISTRICT");
});

test("62 TEAM first invocation stops below threshold", async () => {
  const db = new Db(); const result = await run(db, "TEAM_100K_V1");
  assert.strictEqual(result.completedOrders, 1); assert.strictEqual(result.totalOrders, 2); assert.strictEqual(result.scenarioCompleted, false);
  assert.strictEqual(result.after.teamPerformanceFen, 9999999); assert.strictEqual(result.after.identityLevel, "MEMBER");
});

test("63 TEAM second invocation reaches threshold and completes", async () => {
  const db = new Db(); await run(db, "TEAM_100K_V1"); const result = await run(db, "TEAM_100K_V1");
  assert.strictEqual(result.completedOrders, 2); assert.strictEqual(result.remainingOrders, 0); assert.strictEqual(result.scenarioCompleted, true); assert.strictEqual(result.alreadyProcessed, false);
  assert.strictEqual(result.after.teamPerformanceFen, 10000000); assert.strictEqual(result.after.identityLevel, "DISTRICT");
});

test("64 completed scenario distinguishes final work from later idempotent calls", async () => {
  const db = new Db(); const completed = await completeScenario(db, "TEAM_100K_V1"); const repeated = await run(db, "TEAM_100K_V1");
  assert.strictEqual(completed.scenarioCompleted, true); assert.strictEqual(completed.alreadyProcessed, false);
  assert.strictEqual(repeated.scenarioCompleted, true); assert.strictEqual(repeated.alreadyProcessed, true);
});

test("65 Admin Web orchestrates upgrade chunks sequentially with a bounded pause", () => {
  const service = fs.readFileSync(path.join(ROOT, "admin-web/src/services/test-tools.js"), "utf8");
  const block = service.slice(service.indexOf("export async function completeUpgradeTestScenario"));
  assert.match(block, /await prepareUpgradeTestScenario\(scenarioKey\)/); assert.match(block, /result\.scenarioCompleted === true/); assert.match(block, /await wait\(upgradeChunkCooldownMs\(\)\)/);
  assert.doesNotMatch(block, /Promise\.all/);
});

test("66 normal chunk cooldown is between 1500 and 2500 milliseconds", async () => {
  const policy = await import(pathToFileURL(path.join(ROOT, "admin-web/src/config/upgrade-test-policy.js")).href);
  assert.strictEqual(policy.upgradeChunkCooldownMs(() => 0), 1500); assert.strictEqual(policy.upgradeChunkCooldownMs(() => 0.999999), 2500);
});

test("67 normal chunk scheduling no longer uses the old 200 millisecond delay", () => {
  const service = fs.readFileSync(path.join(ROOT, "admin-web/src/services/test-tools.js"), "utf8");
  const policy = fs.readFileSync(path.join(ROOT, "admin-web/src/config/upgrade-test-policy.js"), "utf8");
  assert.doesNotMatch(service + policy, /CHUNK_(?:DELAY|COOLDOWN).*?200(?:\D|$)/); assert.doesNotMatch(service, /wait\(200\)/);
});

for (const reason of ["TransactionBusy", "TransactionConflict"]) {
  test(`upgrade action exposes exhausted ${reason} as safe retryable progress`, async () => {
    const db = new Db(); await run(db, "DISTRICT_TO_CITY_V1");
    db.transactionFailures = Array(5).fill(reason);
    await assert.rejects(() => run(db, "DISTRICT_TO_CITY_V1"), (error) => {
      assert.strictEqual(error.code, "UPGRADE_TEST_TRANSACTION_RETRYABLE"); assert.strictEqual(error.retryable, true);
      assert.strictEqual(error.reason, reason === "TransactionBusy" ? "TRANSACTION_BUSY" : "TRANSACTION_CONFLICT");
      assert.strictEqual(error.scenarioKey, "DISTRICT_TO_CITY_V1"); assert.strictEqual(error.completedOrders, 1); assert.strictEqual(error.remainingOrders, 1); return true;
    });
  });
}

test("70 non-transaction failures are not classified as retryable", () => {
  assert.strictEqual(retryableTransactionReason(new Error("PathNotViable")), "");
  const source = fs.readFileSync(path.join(ROOT, "cloudfunctions/initTestEnvironment/index.js"), "utf8");
  assert.match(source, /retryable: false/); assert.doesNotMatch(source, /error\.stack/);
});

test("71 Admin Web only retries the explicit upgrade transaction protocol", async () => {
  const policy = await import(pathToFileURL(path.join(ROOT, "admin-web/src/config/upgrade-test-policy.js")).href);
  assert.strictEqual(policy.isRetryableUpgradeError({ code: "UPGRADE_TEST_TRANSACTION_RETRYABLE", retryable: true, reason: "TRANSACTION_BUSY" }), true);
  assert.strictEqual(policy.isRetryableUpgradeError({ code: "UPGRADE_TEST_TRANSACTION_RETRYABLE", retryable: true, reason: "TRANSACTION_CONFLICT" }), true);
  assert.strictEqual(policy.isRetryableUpgradeError({ code: "INTERNAL_ERROR", retryable: true, reason: "TRANSACTION_BUSY" }), false);
  assert.strictEqual(policy.isRetryableUpgradeError({ code: "UPGRADE_TEST_TRANSACTION_RETRYABLE", retryable: true, reason: "PathNotViable" }), false);
});

test("72 outer recovery is bounded to two retries", async () => {
  const policy = await import(pathToFileURL(path.join(ROOT, "admin-web/src/config/upgrade-test-policy.js")).href);
  const service = fs.readFileSync(path.join(ROOT, "admin-web/src/services/test-tools.js"), "utf8");
  assert.strictEqual(policy.UPGRADE_MAX_RECOVERY_RETRIES, 2); assert.match(service, /recoveryRetries >= UPGRADE_MAX_RECOVERY_RETRIES/);
});

test("73 retry cooldown is longer and still bounded", async () => {
  const policy = await import(pathToFileURL(path.join(ROOT, "admin-web/src/config/upgrade-test-policy.js")).href);
  assert.strictEqual(policy.upgradeRetryCooldownMs(() => 0), 2000); assert.strictEqual(policy.upgradeRetryCooldownMs(() => 0.999999), 3000);
});

test("74 DISTRICT one-of-two persisted state resumes with only the one-fen order", async () => {
  const db = new Db(); const first = await run(db, "DISTRICT_TO_CITY_V1"); const firstRecord = db.rows("performanceRecords")[0];
  assert.strictEqual(first.completedOrders, 1); assert.strictEqual(first.after.teamPerformanceFen, 99999999); assert.strictEqual(first.after.identityLevel, "DISTRICT");
  const second = await run(db, "DISTRICT_TO_CITY_V1");
  assert.strictEqual(second.completedOrders, 2); assert.strictEqual(db.rows("performanceRecords").filter((item) => item._id === firstRecord._id).length, 1);
  assert.strictEqual(second.after.teamPerformanceFen, 100000000); assert.strictEqual(second.after.identityLevel, "CITY");
});

test("75 DISTRICT recovery writes exactly one CITY upgrade record", async () => {
  const db = new Db(); await run(db, "DISTRICT_TO_CITY_V1"); await run(db, "DISTRICT_TO_CITY_V1"); await run(db, "DISTRICT_TO_CITY_V1");
  const records = db.rows("agentLevelRecords").filter((item) => item.userId === "TEST_UPGRADE_CITY");
  assert.strictEqual(records.length, 1); assert.strictEqual(records[0].fromLevel, "DISTRICT"); assert.strictEqual(records[0].toLevel, "CITY");
});

test("76 exhausted outer recovery keeps a clear resumable UI message", () => {
  const page = fs.readFileSync(path.join(ROOT, "admin-web/src/views/TestToolsPage.vue"), "utf8");
  assert.match(page, /数据库持续繁忙，已停止自动重试；当前进度已保留/);
});

(async () => { let passed = 0; for (const item of tests) { try { await item.fn(); passed += 1; console.log(`PASS ${item.name}`); } catch (error) { console.error(`FAIL ${item.name}`); console.error(error); } } console.log(`Identity upgrade TEST harness: ${passed}/${tests.length} PASS`); if (passed !== tests.length) process.exitCode = 1; })();
