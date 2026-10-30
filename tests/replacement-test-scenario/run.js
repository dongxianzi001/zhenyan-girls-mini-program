const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  PREPARE_REPLACEMENT_CONFIRMATION,
  PRODUCTION_ENV_ID,
  REPLACEMENT_TEST_NAMESPACE,
  TEST_ENV_ID
} = require("../../cloudfunctions/initTestEnvironment/lib/constants");
const { executeAction } = require("../../cloudfunctions/initTestEnvironment/lib/actions");
const { IDS, prepareReplacementTestScenario } = require("../../cloudfunctions/initTestEnvironment/lib/replacement-test-scenario");

const ANCHOR_ID = "a8add1456a96d40301308ebb57315f2a";
function clone(value) { return structuredClone(value); }
function matches(row, query) { return Object.entries(query || {}).every(([key, value]) => row[key] === value); }

class Query {
  constructor(db, state, name, query = {}) { this.db = db; this.state = state; this.name = name; this.query = query; this.maximum = Infinity; }
  where(query) { return new Query(this.db, this.state, this.name, query); }
  limit(value) { this.maximum = value; return this; }
  async get() { return { data: (this.state[this.name] || []).filter((row) => matches(row, this.query)).slice(0, this.maximum).map(clone) }; }
}
class Collection extends Query {
  constructor(db, state, name) { super(db, state, name); }
  async add({ data }) {
    const rows = this.state[this.name] || (this.state[this.name] = []);
    if (rows.some((row) => row._id === data._id)) { const error = new Error("duplicate"); error.code = "DUPLICATE_KEY"; throw error; }
    rows.push(clone(data));
    return { _id: data._id };
  }
}
class MemoryDb {
  constructor(seed = {}) { this.state = clone(seed); this.clock = 0; }
  collection(name) { return new Collection(this, this.state, name); }
  serverDate() { this.clock += 1; return new Date(Date.UTC(2026, 8, 4, 0, 0, 0, this.clock)); }
  async runTransaction(callback) {
    const state = clone(this.state);
    const result = await callback({ collection: (name) => new Collection(this, state, name) });
    this.state = state;
    return { result };
  }
  rows(name) { return clone(this.state[name] || []); }
  one(name, id) { return this.rows(name).find((row) => row._id === id); }
  update(name, id, data) { Object.assign(this.state[name].find((row) => row._id === id), clone(data)); }
}

function anchor(overrides = {}) {
  return Object.assign({
    _id: ANCHOR_ID,
    openid: "REAL_TEST_WECHAT_OPENID",
    nickname: "真实测试用户B",
    inviteCode: "REALTESTB",
    participantStatus: "ACTIVE",
    identityLevel: "CITY",
    settlementLevel: "DISTRICT",
    referrerUserId: "TEST_USER_MEMBER",
    customField: "must-remain"
  }, overrides);
}
function createDb(anchorOverrides = {}) {
  return new MemoryDb({
    users: [anchor(anchorOverrides), { _id: "TEST_USER_MEMBER", participantStatus: "ACTIVE", openid: "TEST_NON_WECHAT_EXISTING" }],
    referralRelations: [{ _id: "ANCHOR_PARENT", userId: ANCHOR_ID, referrerUserId: "TEST_USER_MEMBER" }],
    replacementRecords: [],
    performanceRecords: [{ _id: "ANCHOR_PERFORMANCE", buyerUserId: ANCHOR_ID, performanceFen: 999900 }],
    rewardLedgers: [{ _id: "ANCHOR_REWARD", userId: ANCHOR_ID, amountFen: 199980 }],
    directRewardSequences: [{ _id: ANCHOR_ID, userId: ANCHOR_ID, directEligibleOrderCount: 5 }],
    orders: [{ _id: "ANCHOR_ORDER", buyerUserId: ANCHOR_ID, status: "RECEIVED" }],
    wallets: [{ _id: "ANCHOR_WALLET", userId: ANCHOR_ID, availableBalanceFen: 12345 }], walletRecords: [], withdrawRequests: [], quarterlyPerformance: [], agentProfiles: [], quarterSettlements: [],
    systemSettings: [{ _id: "ADMIN_UIDS", key: "adminUids", value: ["TEST_ADMIN_UID"] }]
  });
}
function options(db, overrides = {}) {
  return Object.assign({
    action: "prepareReplacementTestScenario",
    confirmation: PREPARE_REPLACEMENT_CONFIRMATION,
    anchorUserId: ANCHOR_ID,
    diagnostic: { resolvedEnvId: TEST_ENV_ID, source: "SCF_NAMESPACE", functionName: "initTestEnvironment" },
    getDatabase: () => db,
    getIdentity: () => ({ uid: "TEST_ADMIN_UID", openId: "" })
  }, overrides);
}
async function prepare(db, overrides = {}) {
  return prepareReplacementTestScenario(Object.assign({ db, envId: TEST_ENV_ID, confirmation: PREPARE_REPLACEMENT_CONFIRMATION, anchorUserId: ANCHOR_ID }, overrides));
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test("1 real active anchor initializes the scenario", async () => {
  const result = await executeAction(options(createDb()));
  assert.deepStrictEqual(result.summary, { created: 8, alreadyExists: 0 });
  assert.strictEqual(result.users.B, ANCHOR_ID);
});
test("2 missing anchor is rejected", async () => {
  await assert.rejects(() => prepare(createDb(), { anchorUserId: "MISSING" }), (error) => error.code === "REPLACEMENT_TEST_ANCHOR_NOT_FOUND");
});
test("2a fixture users cannot be used as the anchor", async () => {
  await assert.rejects(() => prepare(createDb(), { anchorUserId: IDS.C }), (error) => error.code === "INVALID_REPLACEMENT_TEST_ANCHOR");
});
test("3 inactive anchor is rejected", async () => {
  await assert.rejects(() => prepare(createDb({ participantStatus: "INACTIVE" })), (error) => error.code === "REPLACEMENT_TEST_ANCHOR_INACTIVE");
});
test("4 anchor openid is never modified", async () => {
  const db = createDb(); const before = db.one("users", ANCHOR_ID).openid; await prepare(db); assert.strictEqual(db.one("users", ANCHOR_ID).openid, before);
});
test("5 anchor existing referrer is never modified", async () => {
  const db = createDb(); const before = db.one("users", ANCHOR_ID).referrerUserId; await prepare(db); assert.strictEqual(db.one("users", ANCHOR_ID).referrerUserId, before);
});
test("6 anchor identity and participation fields are never modified", async () => {
  const db = createDb(); const before = db.one("users", ANCHOR_ID); await prepare(db); const after = db.one("users", ANCHOR_ID);
  for (const field of ["identityLevel", "settlementLevel", "participantStatus", "inviteCode", "customField"]) assert.strictEqual(after[field], before[field]);
});
test("7 C is an active DISTRICT directly under the anchor", async () => {
  const db = createDb(); await prepare(db); const c = db.one("users", IDS.C);
  assert.strictEqual(c.referrerUserId, ANCHOR_ID); assert.strictEqual(c.participantStatus, "ACTIVE"); assert.strictEqual(c.identityLevel, "DISTRICT");
  assert.ok(db.rows("referralRelations").some((row) => row.userId === IDS.C && row.referrerUserId === ANCHOR_ID));
});
test("8 D remains directly under C", async () => {
  const db = createDb(); await prepare(db); assert.strictEqual(db.one("users", IDS.D).referrerUserId, IDS.C);
});
test("9 E starts active and independent", async () => {
  const db = createDb(); await prepare(db); const e = db.one("users", IDS.E);
  assert.strictEqual(e.referrerUserId, null); assert.strictEqual(e.participantStatus, "ACTIVE"); assert.strictEqual(e.identityLevel, "MEMBER");
  assert.strictEqual(db.rows("referralRelations").some((row) => row.userId === IDS.E), false);
});
test("10 C owns the isolated historical records", async () => {
  const db = createDb(); await prepare(db);
  assert.strictEqual(db.rows("performanceRecords").filter((row) => row.buyerUserId === IDS.C).length, 1);
  assert.strictEqual(db.rows("rewardLedgers").filter((row) => row.userId === IDS.C).length, 1);
  assert.strictEqual(db.rows("directRewardSequences").filter((row) => row.userId === IDS.C).length, 1);
  assert.deepStrictEqual(db.rows("performanceRecords").find((row) => row.buyerUserId === IDS.C).ancestorUserIds, []);
});
test("11 anchor wallet remains byte-for-byte unchanged", async () => {
  const db = createDb(); const before = db.rows("wallets"); await prepare(db); assert.deepStrictEqual(db.rows("wallets"), before);
});
test("12 anchor direct sequence remains unchanged", async () => {
  const db = createDb(); const before = db.rows("directRewardSequences").find((row) => row.userId === ANCHOR_ID); await prepare(db);
  assert.deepStrictEqual(db.rows("directRewardSequences").find((row) => row.userId === ANCHOR_ID), before);
});
test("13 no reward ledger is generated for the anchor", async () => {
  const db = createDb(); const before = db.rows("rewardLedgers").filter((row) => row.userId === ANCHOR_ID); await prepare(db);
  assert.deepStrictEqual(db.rows("rewardLedgers").filter((row) => row.userId === ANCHOR_ID), before);
});
test("14 preparation generates no order or payment data", async () => {
  const db = createDb(); const before = db.rows("orders"); await prepare(db); assert.deepStrictEqual(db.rows("orders"), before); assert.deepStrictEqual(db.rows("walletRecords"), []);
});
test("15 repeated initialization is idempotent", async () => {
  const db = createDb(); await prepare(db); const result = await prepare(db);
  assert.deepStrictEqual(result.summary, { created: 0, alreadyExists: 8 }); assert.strictEqual(db.rows("referralRelations").length, 3);
});
test("16 a used scenario cannot reactivate C or detach E", async () => {
  const db = createDb(); await prepare(db); db.update("users", IDS.C, { participantStatus: "INACTIVE" }); db.update("users", IDS.E, { referrerUserId: ANCHOR_ID });
  await assert.rejects(() => prepare(db), (error) => error.code === "SCENARIO_ALREADY_USED");
  assert.strictEqual(db.one("users", IDS.C).participantStatus, "INACTIVE"); assert.strictEqual(db.one("users", IDS.E).referrerUserId, ANCHOR_ID);
});
test("17 production environment is hard rejected", async () => {
  await assert.rejects(() => prepare(createDb(), { envId: PRODUCTION_ENV_ID }), (error) => error.code === "PRODUCTION_ENVIRONMENT_FORBIDDEN");
});
test("18 non administrator is rejected before writes", async () => {
  const db = createDb(); await assert.rejects(() => executeAction(options(db, { getIdentity: () => ({ uid: "OTHER" }) })), (error) => error.code === "ADMIN_REQUIRED");
  assert.strictEqual(db.one("users", IDS.C), undefined);
});
test("19 formal replacement API authentication is unchanged", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../cloudfunctions/replacementApi/index.js"), "utf8");
  assert.match(source, /resolveWechatOpenId\(cloud,\s*business\)/); assert.match(source, /assertWechatUserIdentity/);
  assert.doesNotMatch(source, /event\.(?:userId|openid|openId)|impersonat|force|TEST_REPL/);
});
test("20 fixture identifiers match the existing formal lookup inputs", async () => {
  const db = createDb(); const result = await prepare(db);
  assert.deepStrictEqual(result.identifiers.C, { userId: IDS.C, inviteCode: "TESTREPLC" });
  assert.deepStrictEqual(result.identifiers.E, { userId: IDS.E, inviteCode: "TESTREPLE" });
});
test("21 test users have explicit non-WeChat sentinel identities", async () => {
  const db = createDb(); await prepare(db);
  for (const user of [db.one("users", IDS.C), db.one("users", IDS.D), db.one("users", IDS.E)]) {
    assert.strictEqual(user.authIdentityKind, "TEST_NON_WECHAT"); assert.match(user.openid, /^TEST_NON_WECHAT_TEST_REPL_/); assert.strictEqual(user.seedNamespace, REPLACEMENT_TEST_NAMESPACE);
  }
});
test("22 preparation code cannot write protected business collections", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../cloudfunctions/initTestEnvironment/lib/replacement-test-scenario.js"), "utf8");
  for (const name of ["orders", "wallets", "walletRecords", "withdrawRequests", "quarterlyPerformance", "quarterSettlements", "agentProfiles"]) {
    assert.doesNotMatch(source, new RegExp(`collection\\([\"']${name}[\"']\\)\\.(?:add|doc)`));
  }
});
test("23 the user-facing entry opens the existing formal replacement page", () => {
  const mine = fs.readFileSync(path.resolve(__dirname, "../../miniprogram/pages/mine/index.js"), "utf8");
  const page = fs.readFileSync(path.resolve(__dirname, "../../miniprogram/pages/replacement-apply/index.js"), "utf8");
  assert.match(mine, /label:\s*"人员顶替"[^\n]+url:\s*"\/pages\/replacement-apply\/index"/);
  assert.match(page, /replacementService\.getEligibleOriginalMembers\(\)/);
  assert.match(page, /replacementService\.lookupReplacementUser\(keyword\)/);
  assert.match(page, /submitReplacementRequest\(\{\s*originalUserId:\s*original\._id,\s*replacementUserId:\s*replacement\._id/);
});

(async () => {
  let passed = 0;
  for (const item of tests) {
    try { await item.fn(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}`); console.error(error); }
  }
  console.log(`Real-anchor replacement TEST scenario tests: ${passed}/${tests.length} PASS`);
  if (passed !== tests.length) process.exitCode = 1;
})();
