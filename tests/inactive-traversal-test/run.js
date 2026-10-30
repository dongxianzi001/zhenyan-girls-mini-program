const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  CREATE_INACTIVE_TRAVERSAL_CONFIRMATION,
  PRODUCTION_ENV_ID,
  TEST_ENV_ID
} = require("../../cloudfunctions/initTestEnvironment/lib/constants");
const { executeAction } = require("../../cloudfunctions/initTestEnvironment/lib/actions");
const { ORDER_ID, buildVerificationResult } = require("../../cloudfunctions/initTestEnvironment/lib/inactive-traversal-test");

const ROOT = path.resolve(__dirname, "..", "..");
const B = "a8add1456a96d40301308ebb57315f2a";
function clone(value) { if (value instanceof Date) return new Date(value); if (Array.isArray(value)) return value.map(clone); if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])); return value; }
function matches(row, query) { return Object.entries(query || {}).every(([key, value]) => row[key] === value); }
function applyUpdate(row, data) { const next = Object.assign({}, row); for (const [key, value] of Object.entries(data || {})) next[key] = clone(value && value.__wholeObjectSet ? value.value : value); return next; }
class Query {
  constructor(db, state, name, query = {}) { this.db = db; this.state = state; this.name = name; this.query = query; this.maximum = Infinity; this.offset = 0; }
  where(query) { return new Query(this.db, this.state, this.name, query); }
  limit(value) { this.maximum = value; return this; }
  skip(value) { this.offset = value; return this; }
  orderBy() { return this; }
  async get() { return { data: (this.state[this.name] || []).filter((row) => matches(row, this.query)).slice(this.offset, this.offset + this.maximum).map(clone) }; }
  async count() { return { total: (this.state[this.name] || []).filter((row) => matches(row, this.query)).length }; }
}
class Collection extends Query {
  constructor(db, state, name) { super(db, state, name); }
  doc(id) { return { update: async ({ data }) => { const rows = this.state[this.name] || []; const index = rows.findIndex((row) => row._id === id); if (index < 0) throw new Error(`missing ${this.name}/${id}`); rows[index] = applyUpdate(rows[index], data); }, remove: async () => { const rows = this.state[this.name] || []; const index = rows.findIndex((row) => row._id === id); if (index >= 0) rows.splice(index, 1); } }; }
  async add({ data }) { const rows = this.state[this.name] || (this.state[this.name] = []); if (data._id && rows.some((row) => row._id === data._id)) throw new Error("DUPLICATE_KEY"); const id = data._id || `${this.name}_${++this.db.nextId}`; rows.push(Object.assign({ _id: id }, clone(data))); return { _id: id }; }
}
class Db {
  constructor(state) { this.state = clone(state); this.nextId = 0; }
  collection(name) { return new Collection(this, this.state, name); }
  get command() { return { set: (value) => ({ __wholeObjectSet: true, value: clone(value) }) }; }
  serverDate() { return new Date("2026-09-04T00:00:00.000Z"); }
  async runTransaction(callback) { const state = clone(this.state); const result = await callback({ collection: (name) => new Collection(this, state, name) }); this.state = state; return { result }; }
  rows(name) { return clone(this.state[name] || []); }
  one(name, id) { return this.rows(name).find((row) => row._id === id); }
  update(name, id, data) { Object.assign(this.state[name].find((row) => row._id === id), clone(data)); }
}
function user(id, referrerUserId, level, status = "ACTIVE") { return { _id: id, openid: `TEST_NON_WECHAT_${id}`, referrerUserId: referrerUserId || "", identityLevel: level || "MEMBER", participantStatus: status }; }
function profile(id, level, downline = 0) { return { _id: `PROFILE_${id}`, userId: id, identityLevel: level, settlementLevel: "MEMBER", cumulativePersonalPerformanceFen: 0, cumulativeDownlinePerformanceFen: downline, cumulativeDirectValidOrderCount: 0, cumulativeUpgradePersonalPerformanceFen: 0, cumulativeUpgradeDownlinePerformanceFen: downline, cumulativeUpgradeDirectValidOrderCount: 0, directCityAgentCount: 0 }; }
function createDb(overrides = {}) {
  const state = {
    users: [user("TEST_REPL_D", "TEST_REPL_C"), user("TEST_REPL_C", B, "DISTRICT", "INACTIVE"), user("TEST_REPL_E", B), user(B, "TEST_USER_MEMBER"), user("TEST_USER_MEMBER", "TEST_USER_DISTRICT"), user("TEST_USER_DISTRICT", "TEST_USER_CITY", "DISTRICT"), user("TEST_USER_CITY", "TEST_USER_PROVINCE", "CITY"), user("TEST_USER_PROVINCE", "", "PROVINCE")],
    referralRelations: [{ _id: "D-C", userId: "TEST_REPL_D", referrerUserId: "TEST_REPL_C" }, { _id: "C-B", userId: "TEST_REPL_C", referrerUserId: B }, { _id: "E-B", userId: "TEST_REPL_E", referrerUserId: B }],
    replacementRecords: [{ _id: "REPL", originalUserId: "TEST_REPL_C", replacementUserId: "TEST_REPL_E", referrerUserId: B, status: "APPROVED" }],
    performanceRecords: [{ _id: "TEST_REPL_PERFORMANCE_C", orderId: "TEST_REPL_HISTORY_REFERENCE", buyerUserId: "TEST_REPL_C", performanceFen: 10000 }],
    rewardLedgers: [{ _id: "TEST_REPL_LEDGER_C", idempotencyKey: "TEST:REPLACEMENT:HISTORY:C", userId: "TEST_REPL_C", amountFen: 1000, rewardType: "TEST_HISTORY" }],
    directRewardSequences: [{ _id: "TEST_REPL_C", userId: "TEST_REPL_C", directEligibleOrderCount: 2 }, { _id: B, userId: B, directEligibleOrderCount: 4 }],
    agentProfiles: [profile("TEST_REPL_C", "DISTRICT", 10000), profile(B, "MEMBER"), profile("TEST_USER_MEMBER", "MEMBER"), profile("TEST_USER_DISTRICT", "DISTRICT"), profile("TEST_USER_CITY", "CITY"), profile("TEST_USER_PROVINCE", "PROVINCE")],
    agentLevelRecords: [], quarterlyPerformance: [], orders: [], systemSettings: [{ _id: "ADMIN", key: "adminUids", value: ["TEST_ADMIN_UID"] }], regionAgents: [], adminAuditLogs: [], wallets: [], walletRecords: [], withdrawRequests: [], quarterSettlements: [], referralCandidates: []
  };
  for (const [name, rows] of Object.entries(overrides)) state[name] = rows;
  return new Db(state);
}
function options(db, overrides = {}) { return Object.assign({ action: "createInactiveTraversalTestOrder", confirmation: CREATE_INACTIVE_TRAVERSAL_CONFIRMATION, diagnostic: { resolvedEnvId: TEST_ENV_ID }, getDatabase: () => db, getIdentity: () => ({ uid: "TEST_ADMIN_UID" }) }, overrides); }
async function run(db, overrides) { return executeAction(options(db, overrides)); }
const tests = []; const test = (name, fn) => tests.push({ name, fn });
test("1 active C is rejected", async () => { const db = createDb(); db.update("users", "TEST_REPL_C", { participantStatus: "ACTIVE" }); await assert.rejects(() => run(db), (error) => error.code === "ORIGINAL_USER_NOT_INACTIVE"); });
test("2 D detached from C is rejected", async () => { const db = createDb(); db.update("users", "TEST_REPL_D", { referrerUserId: B }); await assert.rejects(() => run(db), (error) => error.code === "TEST_BUYER_RELATION_CHANGED"); });
test("3 unapproved replacement is rejected", async () => { const db = createDb(); db.update("replacementRecords", "REPL", { status: "PENDING" }); await assert.rejects(() => run(db), (error) => error.code === "REPLACEMENT_NOT_APPROVED"); });
test("4 production environment is hard rejected", async () => { await assert.rejects(() => run(createDb(), { diagnostic: { resolvedEnvId: PRODUCTION_ENV_ID } }), (error) => error.code === "PRODUCTION_ENVIRONMENT_FORBIDDEN"); });
test("5 non-admin is rejected", async () => { await assert.rejects(() => run(createDb(), { getIdentity: () => ({ uid: "OTHER" }) }), (error) => error.code === "ADMIN_REQUIRED"); });
test("6 exact confirmation is required", async () => { await assert.rejects(() => run(createDb(), { confirmation: "WRONG" }), (error) => error.code === "INACTIVE_TRAVERSAL_CONFIRMATION_REQUIRED"); });
let shared;
async function outcome() { if (!shared) { const db = createDb(); const first = await run(db); shared = { db, first }; } return shared; }
test("7 deterministic order is created once", async () => { const { db } = await outcome(); assert.strictEqual(db.rows("orders").filter((item) => item._id === ORDER_ID).length, 1); });
test("8 formal processor creates one performance record", async () => { const { db } = await outcome(); assert.strictEqual(db.rows("performanceRecords").filter((item) => item.orderId === ORDER_ID).length, 1); });
test("9 ancestor snapshot retains inactive C", async () => { const { first } = await outcome(); assert.strictEqual(first.after.ancestorUserIds[0], "TEST_REPL_C"); });
test("10 C receives no direct reward", async () => { const { db } = await outcome(); assert.strictEqual(db.rows("rewardLedgers").some((item) => item.sourceOrderId === ORDER_ID && item.userId === "TEST_REPL_C"), false); });
test("11 C sequence stays at two", async () => { const { first } = await outcome(); assert.strictEqual(first.after.original.directEligibleOrderCount, 2); });
test("12 C receives no umbrella reward", async () => { const { db } = await outcome(); assert.strictEqual(db.rows("rewardLedgers").some((item) => item.sourceOrderId === ORDER_ID && item.userId === "TEST_REPL_C"), false); });
test("13 C aggregate delta stays zero", async () => { const { first } = await outcome(); assert.deepStrictEqual(Object.values(first.after.original.aggregateDelta), [0, 0, 0, 0]); });
test("14 traversal continues beyond C", async () => { const { first } = await outcome(); assert.ok(first.after.ancestorUserIds.includes(B)); assert.ok(first.after.eligibleActiveAncestorUserIds.includes(B)); });
test("15 active ancestors receive formal performance aggregation", async () => { const { first } = await outcome(); assert.strictEqual(first.after.anchor.aggregateDelta.cumulativeDownlinePerformanceFen, 999900); assert.strictEqual(first.after.anchor.aggregateDelta.quarterlyTeamPerformanceFen, 999900); });
test("16 direct reward is cancelled rather than transferred", async () => { const { first } = await outcome(); assert.strictEqual(first.after.beneficiaries.direct, ""); assert.strictEqual(first.after.anchor.directEligibleOrderCount, first.before.anchor.directEligibleOrderCount); });
test("17 CITY beneficiary comes from formal traversal", async () => { const { first } = await outcome(); assert.strictEqual(first.before.beneficiaries.city, "TEST_USER_CITY"); assert.strictEqual(first.after.beneficiaries.city, "TEST_USER_CITY"); });
test("18 PROVINCE beneficiary comes from formal traversal", async () => { const { first } = await outcome(); assert.strictEqual(first.before.beneficiaries.province, "TEST_USER_PROVINCE"); assert.strictEqual(first.after.beneficiaries.province, "TEST_USER_PROVINCE"); });
test("19 replacement E is not in D history", async () => { const { first } = await outcome(); assert.strictEqual(first.after.ancestorUserIds.includes("TEST_REPL_E"), false); });
test("20 D remains under C", async () => { const { db } = await outcome(); assert.strictEqual(db.one("users", "TEST_REPL_D").referrerUserId, "TEST_REPL_C"); });
test("21 C historical performance stays unchanged", async () => { const { db } = await outcome(); assert.strictEqual(db.one("performanceRecords", "TEST_REPL_PERFORMANCE_C").performanceFen, 10000); });
test("22 C historical reward stays unchanged", async () => { const { db } = await outcome(); assert.strictEqual(db.one("rewardLedgers", "TEST_REPL_LEDGER_C").amountFen, 1000); });
test("23 C historical sequence stays unchanged", async () => { const { db } = await outcome(); assert.strictEqual(db.one("directRewardSequences", "TEST_REPL_C").directEligibleOrderCount, 2); });
test("24 repeated action is idempotent", async () => { const { db, first } = await outcome(); const second = await run(db); assert.strictEqual(first.alreadyProcessed, false); assert.strictEqual(second.alreadyProcessed, true); assert.deepStrictEqual(second.after, first.after); });
test("25 repeated action creates no duplicate rewards", async () => { const { db } = await outcome(); await run(db); assert.strictEqual(db.rows("rewardLedgers").filter((item) => item.sourceOrderId === ORDER_ID).length, 2); });
test("26 repeated action advances no sequence", async () => { const { db } = await outcome(); const before = db.rows("directRewardSequences"); await run(db); assert.deepStrictEqual(db.rows("directRewardSequences"), before); });
test("27 repeated action creates no duplicate performance", async () => { const { db } = await outcome(); await run(db); assert.strictEqual(db.rows("performanceRecords").filter((item) => item.orderId === ORDER_ID).length, 1); });
test("28 formal replacement record is not modified", async () => { const db = createDb(); const before = db.one("replacementRecords", "REPL"); await run(db); assert.deepStrictEqual(db.one("replacementRecords", "REPL"), before); });
test("29 harness calls the production processor instead of copying reward math", () => { const value = fs.readFileSync(path.join(ROOT, "cloudfunctions/initTestEnvironment/lib/inactive-traversal-test.js"), "utf8"); assert.match(value, /processOrderRewards\(\{ db, orderId: ORDER_ID \}\)/); assert.doesNotMatch(value, /2000\s*,\s*3000\s*,\s*5000|directRewardRateBps|calculateDirectReward/); });
test("30 admin service sends no claimed identity or environment", () => { const value = fs.readFileSync(path.join(ROOT, "admin-web/src/services/test-tools.js"), "utf8"); const block = value.slice(value.indexOf("export function createInactiveTraversalTestOrder")); assert.match(block, /action: "createInactiveTraversalTestOrder"/); assert.doesNotMatch(block, /adminUid|openid|isAdmin|force|envId/); });
test("31 TEST page exposes the inactive traversal card", () => { const value = fs.readFileSync(path.join(ROOT, "admin-web/src/views/TestToolsPage.vue"), "utf8"); assert.match(value, /INACTIVE穿透验证/); assert.match(value, /触发D顶替后测试订单/); });
test("32 production remains protected by the build-time TEST-only route", () => { const policy = fs.readFileSync(path.join(ROOT, "admin-web/src/config/test-tools-policy.js"), "utf8"); const router = fs.readFileSync(path.join(ROOT, "admin-web/src/router/index.js"), "utf8"); const vite = fs.readFileSync(path.join(ROOT, "admin-web/vite.config.js"), "utf8"); assert.match(policy, /environment\.environmentName === "test"/); assert.match(router, /testToolRoutes/); assert.match(vite, /mode === 'production'/); assert.match(vite, /testToolRoutes = \[\]/); });
test("33 active MEMBER anchor gets quarterly performance", async () => { const { db, first } = await outcome(); assert.ok(db.rows("quarterlyPerformance").some((item) => item.userId === B)); assert.ok(first.after.persistedPerformanceAncestorUserIds.includes(B)); });
test("34 inactive C has no quarterly performance", async () => { const { db, first } = await outcome(); assert.strictEqual(db.rows("quarterlyPerformance").some((item) => item.userId === "TEST_REPL_C"), false); assert.ok(!first.after.persistedPerformanceAncestorUserIds.includes("TEST_REPL_C")); });
test("35 buyer D quarterly performance is persisted", async () => { const { first } = await outcome(); assert.strictEqual(first.after.buyerPerformance.quarterlyPerformanceExists, true); assert.strictEqual(first.after.buyerPerformance.aggregateDelta.quarterlyTeamPerformanceFen, 999900); assert.strictEqual(first.after.buyerPerformance.persistedForOrder, true); });
test("36 eligible candidates and persisted ancestors are separate facts", async () => { const { first } = await outcome(); assert.notStrictEqual(first.after.eligibleActiveAncestorUserIds, first.after.persistedPerformanceAncestorUserIds); assert.deepStrictEqual(first.after.missingPerformanceAncestorUserIds, []); });
test("37 harness never reports a missing quarterly row as persisted", async () => { const db = createDb(); const first = await run(db); const row = db.rows("quarterlyPerformance").find((item) => item.userId === B); await db.collection("quarterlyPerformance").doc(row._id).remove(); const refreshed = await buildVerificationResult(db, first.before, { alreadyCompleted: true }); assert.ok(refreshed.after.eligibleActiveAncestorUserIds.includes(B)); assert.ok(!refreshed.after.persistedPerformanceAncestorUserIds.includes(B)); assert.ok(refreshed.after.missingPerformanceAncestorUserIds.includes(B)); });
test("38 upstream MEMBER receives exact quarterly delta", async () => { const { first } = await outcome(); const item = first.after.ancestorPerformanceResults.find((entry) => entry.userId === "TEST_USER_MEMBER"); assert.strictEqual(item.aggregateDelta.quarterlyTeamPerformanceFen, 999900); assert.strictEqual(item.persistedForOrder, true); });
test("39 upstream DISTRICT receives exact quarterly delta", async () => { const { first } = await outcome(); const item = first.after.ancestorPerformanceResults.find((entry) => entry.userId === "TEST_USER_DISTRICT"); assert.strictEqual(item.aggregateDelta.quarterlyTeamPerformanceFen, 999900); assert.strictEqual(item.persistedForOrder, true); });
test("40 upstream CITY receives exact quarterly delta", async () => { const { first } = await outcome(); const item = first.after.ancestorPerformanceResults.find((entry) => entry.userId === "TEST_USER_CITY"); assert.strictEqual(item.aggregateDelta.quarterlyTeamPerformanceFen, 999900); assert.strictEqual(item.persistedForOrder, true); });
test("41 upstream PROVINCE receives exact quarterly delta", async () => { const { first } = await outcome(); const item = first.after.ancestorPerformanceResults.find((entry) => entry.userId === "TEST_USER_PROVINCE"); assert.strictEqual(item.aggregateDelta.quarterlyTeamPerformanceFen, 999900); assert.strictEqual(item.persistedForOrder, true); });
test("42 missing quarterly record is created for active ancestor", async () => { const db = createDb(); assert.strictEqual(db.rows("quarterlyPerformance").some((item) => item.userId === B), false); await run(db); assert.strictEqual(db.rows("quarterlyPerformance").filter((item) => item.userId === B).length, 1); });
test("43 existing quarterly record is incremented", async () => { const db = createDb(); db.state.quarterlyPerformance.push({ _id: "Q_B", userId: B, periodKey: "2026-Q3", personalPerformanceFen: 0, downlinePerformanceFen: 123, teamPerformanceFen: 123, directValidOrderCount: 0 }); await run(db); const row = db.one("quarterlyPerformance", "Q_B"); assert.strictEqual(row.downlinePerformanceFen, 1000023); assert.strictEqual(row.teamPerformanceFen, 1000023); });
test("44 MEMBER identity does not suppress ancestor aggregation", async () => { const { first } = await outcome(); const anchor = first.after.ancestorPerformanceResults.find((entry) => entry.userId === B); assert.strictEqual(anchor.eligible, true); assert.strictEqual(anchor.aggregateDelta.cumulativeUpgradeDownlinePerformanceFen, 999900); });
test("45 INACTIVE ancestor existing aggregate is never incremented", async () => { const db = createDb(); db.state.quarterlyPerformance.push({ _id: "Q_C", userId: "TEST_REPL_C", periodKey: "2026-Q3", personalPerformanceFen: 0, downlinePerformanceFen: 10000, teamPerformanceFen: 10000, directValidOrderCount: 0 }); await run(db); const row = db.one("quarterlyPerformance", "Q_C"); assert.strictEqual(row.downlinePerformanceFen, 10000); assert.strictEqual(row.teamPerformanceFen, 10000); });
test("46 every eligible ancestor is persisted in the formal processor", async () => { const { first } = await outcome(); assert.deepStrictEqual(first.after.persistedPerformanceAncestorUserIds, first.after.eligibleActiveAncestorUserIds); assert.strictEqual(first.after.performanceAggregationConsistent, true); });
test("47 repeated action does not increment quarterly aggregates", async () => { const db = createDb(); await run(db); const before = db.rows("quarterlyPerformance"); await run(db); assert.deepStrictEqual(db.rows("quarterlyPerformance"), before); });
test("48 stale stored candidate result is refreshed from persisted data", async () => { const db = createDb(); await run(db); const order = db.one("orders", ORDER_ID); db.update("orders", ORDER_ID, { testVerificationResult: { after: { activePerformanceAncestorUserIds: [B] } } }); const row = db.rows("quarterlyPerformance").find((item) => item.userId === B); await db.collection("quarterlyPerformance").doc(row._id).remove(); const second = await run(db); assert.strictEqual(second.alreadyProcessed, true); assert.ok(second.after.missingPerformanceAncestorUserIds.includes(B)); assert.strictEqual(Object.prototype.hasOwnProperty.call(second.after, "activePerformanceAncestorUserIds"), false); assert.ok(order.testBeforeSnapshot); });
(async () => { let passed = 0; for (const item of tests) { try { await item.fn(); passed += 1; console.log(`PASS ${item.name}`); } catch (error) { console.error(`FAIL ${item.name}`); console.error(error); } } console.log(`Inactive traversal TEST harness: ${passed}/${tests.length} PASS`); if (passed !== tests.length) process.exitCode = 1; })();
