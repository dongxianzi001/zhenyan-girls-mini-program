const assert = require("assert");
const path = require("path");
const Module = require("module");

const ROOT = path.resolve(__dirname, "..", "..");
const {
  AGENT_LEVEL,
  getPeriodKey,
  getSettlementLevel,
  PERFORMANCE_TRANSACTION_MAX_ATTEMPTS,
  recordPerformanceIfNeeded,
  evaluateIdentityUpgrade
} = require(path.join(ROOT, "cloudfunctions", "shared", "performance"));

function clone(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") return Object.keys(value).reduce((result, key) => { result[key] = clone(value[key]); return result; }, {});
  return value;
}
function matches(row, query) { return Object.keys(query || {}).every((key) => row[key] === query[key]); }

class Query {
  constructor(db, state, name, query) { this.db = db; this.state = state; this.name = name; this.query = query || {}; this.take = null; this.offset = 0; }
  where(query) { return new Query(this.db, this.state, this.name, Object.assign({}, this.query, query)); }
  limit(value) { this.take = value; return this; }
  skip(value) { this.offset = value; return this; }
  orderBy() { return this; }
  rows() { let rows = (this.state[this.name] || []).filter((row) => matches(row, this.query)).slice(this.offset); if (this.take !== null) rows = rows.slice(0, this.take); return rows; }
  async get() { return { data: clone(this.rows()) }; }
  async count() { return { total: this.rows().length }; }
  async update({ data }) {
    const rows = this.state[this.name] || []; let updated = 0;
    rows.forEach((row, index) => { if (matches(row, this.query)) { rows[index] = Object.assign({}, row, clone(data)); updated += 1; } });
    return { stats: { updated } };
  }
}
class Collection extends Query {
  constructor(db, state, name) { super(db, state, name, {}); }
  where(query) { return new Query(this.db, this.state, this.name, query); }
  doc(id) {
    return { update: async ({ data }) => {
      const rows = this.state[this.name] || []; const index = rows.findIndex((row) => row._id === id);
      if (index < 0) throw new Error(`missing ${this.name}/${id}`);
      rows[index] = Object.assign({}, rows[index], clone(data)); return { stats: { updated: 1 } };
    } };
  }
  async add({ data }) {
    if (this.db.failOnAdd === this.name) throw new Error(`forced failure ${this.name}`);
    const rows = this.state[this.name] || (this.state[this.name] = []);
    const id = data._id || `${this.name}_${++this.db.nextId}`;
    rows.push(Object.assign({ _id: id }, clone(data))); return { _id: id };
  }
}
class MemoryDb {
  constructor(seed, options) {
    this.state = clone(seed || {});
    this.nextId = 0;
    this.failOnAdd = options && options.failOnAdd;
    this.transactionFailures = options && options.transactionFailures ? options.transactionFailures.slice() : [];
    this.transactionAttempts = 0;
    this.command = { set(value) { return value; } };
  }
  collection(name) { return new Collection(this, this.state, name); }
  serverDate() { return new Date("2026-08-19T00:00:00.000Z"); }
  async runTransaction(callback) {
    this.transactionAttempts += 1;
    const state = clone(this.state); const transaction = { collection: (name) => new Collection(this, state, name) };
    const result = await callback(transaction);
    const failure = this.transactionFailures.length ? this.transactionFailures.shift() : "";
    if (failure) { const error = new Error(`ResourceUnavailable.${failure}`); error.code = failure; throw error; }
    this.state = state; return { result };
  }
  rows(name) { return clone(this.state[name] || []); }
  find(name, id) { return this.rows(name).find((row) => row._id === id); }
}

class ConcurrentDb extends MemoryDb {
  constructor(seed) { super(seed); this.transactionActive = false; this.concurrentConflicts = 0; }
  async runTransaction(callback) {
    if (this.transactionActive) {
      this.transactionAttempts += 1;
      this.concurrentConflicts += 1;
      const error = new Error("ResourceUnavailable.TransactionBusy"); error.code = "TransactionBusy"; throw error;
    }
    this.transactionActive = true;
    try {
      await new Promise((resolve) => setImmediate(resolve));
      return await super.runTransaction(callback);
    } finally {
      this.transactionActive = false;
    }
  }
}

function user(id, referrerUserId, participantStatus) { return { _id: id, openid: `TEST_AGENT_${id}`, nickname: `测试${id}`, referrerUserId: referrerUserId || "", participantStatus: participantStatus || "ACTIVE" }; }
function order(id, buyer, amount, status) { return { _id: id, orderNo: `TEST-${id}`, openid: buyer.openid, goodsAmountFen: amount, payAmountFen: amount, status: status || "RECEIVED", receivedAt: new Date("2026-08-19T00:00:00.000Z") }; }
function profile(userId, identityLevel) { return { _id: `profile_${userId}`, userId, identityLevel: identityLevel || AGENT_LEVEL.MEMBER, settlementLevel: AGENT_LEVEL.MEMBER, currentPeriodKey: getPeriodKey(new Date()), cumulativePersonalPerformanceFen: 0, cumulativeDownlinePerformanceFen: 0, cumulativeDirectValidOrderCount: 0, directCityAgentCount: 0 }; }
function profileOf(db, userId) { return db.rows("agentProfiles").find((item) => item.userId === userId); }
function seedUsers(...users) { return { users, referralRelations: [], performanceRecords: [], agentProfiles: [], agentLevelRecords: [], quarterlyPerformance: [], systemSettings: [] }; }
function loadOrderApi(db, identity) {
  const target = path.join(ROOT, "cloudfunctions", "orderApi", "index.js");
  delete require.cache[require.resolve(target)];
  const cloud = { DYNAMIC_CURRENT_ENV: "test", init() {}, database() { return db; }, getWXContext() { return { OPENID: identity.openid }; } };
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) { return request === "wx-server-sdk" ? cloud : originalRequire.apply(this, arguments); };
  try { return require(target); } finally { Module.prototype.require = originalRequire; }
}
const cases = [];
function test(name, run) { cases.push({ name, run }); }

test("PAID订单不会产生有效业绩", async () => {
  const buyer = user("B"); const db = new MemoryDb(seedUsers(buyer));
  await assert.rejects(() => recordPerformanceIfNeeded({ db, order: order("paid", buyer, 100000, "PAID") }), /ORDER_NOT_RECEIVED/);
  assert.strictEqual(db.rows("performanceRecords").length, 0);
});

test("RECEIVED订单产生一条业绩记录", async () => {
  const buyer = user("B"); const db = new MemoryDb(seedUsers(buyer));
  await recordPerformanceIfNeeded({ db, order: order("received", buyer, 100000) });
  assert.strictEqual(db.rows("performanceRecords").length, 1);
  assert.strictEqual(profileOf(db, "B").cumulativePersonalPerformanceFen, 100000);
});

test("同一订单重复处理保持幂等", async () => {
  const buyer = user("B"); const db = new MemoryDb(seedUsers(buyer)); const value = order("duplicate", buyer, 100000);
  await recordPerformanceIfNeeded({ db, order: value }); const repeated = await recordPerformanceIfNeeded({ db, order: value });
  assert.strictEqual(repeated.alreadyExists, true); assert.strictEqual(db.rows("performanceRecords").length, 1); assert.strictEqual(profileOf(db, "B").cumulativePersonalPerformanceFen, 100000);
});

test("重复确认收货不会重复累计业绩", async () => {
  const buyer = user("B"); const shipped = order("receipt", buyer, 100000, "SHIPPED");
  const db = new MemoryDb(Object.assign(seedUsers(buyer), { orders: [shipped] })); const identity = { openid: buyer.openid }; const api = loadOrderApi(db, identity);
  const first = await api.main({ action: "confirmReceipt", orderId: shipped._id }); const repeated = await api.main({ action: "confirmReceipt", orderId: shipped._id });
  assert.strictEqual(first.success, true); assert.strictEqual(repeated.success, false); assert.strictEqual(repeated.code, "ORDER_CANNOT_RECEIVE"); assert.strictEqual(db.rows("performanceRecords").length, 1);
});

test("直属下级订单累计本人和上级业绩", async () => {
  const a = user("A"); const b = user("B", "A"); const db = new MemoryDb(seedUsers(a, b));
  await recordPerformanceIfNeeded({ db, order: order("direct", b, 100000) });
  assert.strictEqual(profileOf(db, "B").cumulativePersonalPerformanceFen, 100000); assert.strictEqual(profileOf(db, "A").cumulativeDownlinePerformanceFen, 100000); assert.strictEqual(profileOf(db, "A").cumulativeDirectValidOrderCount, 1);
});

test("多层下级订单向所有祖先累计", async () => {
  const a = user("A"); const b = user("B", "A"); const c = user("C", "B"); const db = new MemoryDb(seedUsers(a, b, c));
  await recordPerformanceIfNeeded({ db, order: order("chain", c, 100000) });
  assert.strictEqual(profileOf(db, "B").cumulativeDownlinePerformanceFen, 100000); assert.strictEqual(profileOf(db, "A").cumulativeDownlinePerformanceFen, 100000);
  assert.deepStrictEqual(db.rows("performanceRecords")[0].ancestorUserIds, ["B", "A"]);
});

test("9个不同有效直属成员晋级区代", async () => {
  const a = user("A"); const directUsers = Array.from({ length: 9 }, (_, index) => user(`B${index + 1}`, "A")); const db = new MemoryDb(seedUsers(a, ...directUsers));
  for (let index = 0; index < directUsers.length; index += 1) await recordPerformanceIfNeeded({ db, order: order(`nine-${index + 1}`, directUsers[index], 100) });
  assert.strictEqual(profileOf(db, "A").identityLevel, AGENT_LEVEL.DISTRICT);
});

test("同一直属9单仍只计1个有效直属成员", async () => {
  const a = user("A"); const b = user("B", "A"); const db = new MemoryDb(seedUsers(a, b));
  for (let index = 1; index <= 9; index += 1) await recordPerformanceIfNeeded({ db, order: order(`same-${index}`, b, 100) });
  assert.strictEqual(profileOf(db, "A").identityLevel, AGENT_LEVEL.MEMBER);
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeQualifiedDirectMemberCount, 1);
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeDirectValidOrderCount, 9);
});

test("同一直属100单仍只计1个有效直属成员", async () => {
  const a = user("A"); const b = user("B", "A"); const db = new MemoryDb(seedUsers(a, b));
  for (let index = 1; index <= 100; index += 1) await recordPerformanceIfNeeded({ db, order: order(`hundred-${index}`, b, 1) });
  assert.strictEqual(profileOf(db, "A").identityLevel, AGENT_LEVEL.MEMBER);
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeQualifiedDirectMemberCount, 1);
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeDirectValidOrderCount, 100);
});

test("PACKAGE SINGLE SPECIAL各可使一个直属首次有效", async () => {
  const a = user("A"); const buyers = [user("P", "A"), user("S", "A"), user("X", "A")]; const db = new MemoryDb(seedUsers(a, ...buyers));
  for (let index = 0; index < buyers.length; index += 1) {
    const value = order(`type-${index}`, buyers[index], 1);
    value.productType = ["PACKAGE", "SINGLE", "SPECIAL"][index];
    await recordPerformanceIfNeeded({ db, order: value });
  }
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeQualifiedDirectMemberCount, 3);
});

test("agentUpgradeEligible为false的订单不使直属有效", async () => {
  const a = user("A"); const b = user("B", "A"); const db = new MemoryDb(seedUsers(a, b)); const value = order("not-upgrade-eligible", b, 100);
  value.performanceConfigSnapshot = { teamPerformanceEligible: true, agentUpgradeEligible: false };
  await recordPerformanceIfNeeded({ db, order: value }); await evaluateIdentityUpgrade({ db, userId: "A" });
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeQualifiedDirectMemberCount, 0);
});

test("非直属买家不计入有效直属人数", async () => {
  const a = user("A"); const b = user("B", "A"); const c = user("C", "B"); const db = new MemoryDb(seedUsers(a, b, c));
  await recordPerformanceIfNeeded({ db, order: order("indirect-qualified", c, 100) });
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeQualifiedDirectMemberCount, 0);
  assert.strictEqual(profileOf(db, "B").cumulativeUpgradeQualifiedDirectMemberCount, 1);
});

test("INACTIVE直属不计当前有效直属人数", async () => {
  const a = user("A"); const buyers = Array.from({ length: 9 }, (_, index) => user(`I${index + 1}`, "A", index === 8 ? "INACTIVE" : "ACTIVE")); const db = new MemoryDb(seedUsers(a, ...buyers));
  for (let index = 0; index < buyers.length; index += 1) await recordPerformanceIfNeeded({ db, order: order(`inactive-${index}`, buyers[index], 100) });
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeQualifiedDirectMemberCount, 8);
  assert.strictEqual(profileOf(db, "A").identityLevel, AGENT_LEVEL.MEMBER);
});

test("直属恢复ACTIVE后重复评估仍只计一次", async () => {
  const a = user("A"); const b = user("B", "A", "INACTIVE"); const db = new MemoryDb(seedUsers(a, b));
  await recordPerformanceIfNeeded({ db, order: order("restore-active", b, 100) });
  db.state.users.find((item) => item._id === "B").participantStatus = "ACTIVE";
  await evaluateIdentityUpgrade({ db, userId: "A" }); await evaluateIdentityUpgrade({ db, userId: "A" });
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeQualifiedDirectMemberCount, 1);
});

test("同一订单补偿式重复处理不重复有效直属人数", async () => {
  const a = user("A"); const b = user("B", "A"); const db = new MemoryDb(seedUsers(a, b)); const value = order("qualified-idempotent", b, 100);
  await recordPerformanceIfNeeded({ db, order: value }); await recordPerformanceIfNeeded({ db, order: value }); await evaluateIdentityUpgrade({ db, userId: "A" });
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeQualifiedDirectMemberCount, 1);
});

test("旧直属有效订单笔数不能反推有效直属人数", async () => {
  const a = user("A"); const db = new MemoryDb(Object.assign(seedUsers(a), { agentProfiles: [Object.assign(profile("A"), { cumulativeDirectValidOrderCount: 100, cumulativeUpgradeDirectValidOrderCount: 100 })] }));
  await evaluateIdentityUpgrade({ db, userId: "A" });
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeQualifiedDirectMemberCount, 0);
  assert.strictEqual(profileOf(db, "A").identityLevel, AGENT_LEVEL.MEMBER);
});

test("累计团队业绩达到10万元可晋级区代", async () => {
  const a = user("A"); const b = user("B", "A"); const db = new MemoryDb(seedUsers(a, b));
  await recordPerformanceIfNeeded({ db, order: order("district-performance", b, 10000000) });
  assert.strictEqual(profileOf(db, "A").identityLevel, AGENT_LEVEL.DISTRICT);
});

test("满足100万元时单次评估只晋升一级", async () => {
  const a = user("A"); const b = user("B", "A"); const db = new MemoryDb(seedUsers(a, b));
  await recordPerformanceIfNeeded({ db, order: order("city-sequence", b, 100000000) });
  assert.strictEqual(profileOf(db, "A").identityLevel, AGENT_LEVEL.DISTRICT);
  let records = db.rows("agentLevelRecords").filter((item) => item.userId === "A");
  assert.deepStrictEqual(records.map((item) => [item.fromLevel, item.toLevel]), [["MEMBER", "DISTRICT"]]);
  await evaluateIdentityUpgrade({ db, userId: "A" });
  assert.strictEqual(profileOf(db, "A").identityLevel, AGENT_LEVEL.CITY);
  records = db.rows("agentLevelRecords").filter((item) => item.userId === "A");
  assert.deepStrictEqual(records.map((item) => [item.fromLevel, item.toLevel]), [["MEMBER", "DISTRICT"], ["DISTRICT", "CITY"]]);
});

test("市代直属三名市代及以上晋级省代", async () => {
  const a = user("A"); const b = user("B", "A"); const c = user("C", "A"); const d = user("D", "A");
  const db = new MemoryDb(Object.assign(seedUsers(a, b, c, d), { agentProfiles: [profile("A", "CITY"), profile("B", "CITY"), profile("C", "CITY"), profile("D", "PROVINCE")] }));
  await evaluateIdentityUpgrade({ db, userId: "A" });
  assert.strictEqual(profileOf(db, "A").identityLevel, AGENT_LEVEL.PROVINCE);
});

test("非直属市代不计入省代条件", async () => {
  const a = user("A"); const b = user("B", "A"); const c = user("C", "B"); const d = user("D", "B");
  const db = new MemoryDb(Object.assign(seedUsers(a, b, c, d), { agentProfiles: [profile("A", "CITY"), profile("B", "CITY"), profile("C", "CITY"), profile("D", "CITY")] }));
  await evaluateIdentityUpgrade({ db, userId: "A" });
  assert.strictEqual(profileOf(db, "A").identityLevel, AGENT_LEVEL.CITY); assert.strictEqual(profileOf(db, "A").directCityAgentCount, 1);
});

test("省代季度70万元结算为市代", async () => { assert.strictEqual(getSettlementLevel("PROVINCE", 70000000), "CITY"); });
test("省代季度150万元结算为省代", async () => { assert.strictEqual(getSettlementLevel("PROVINCE", 150000000), "PROVINCE"); });
test("市代季度150万元仍不能超过市代", async () => { assert.strictEqual(getSettlementLevel("CITY", 150000000), "CITY"); });
test("季度低于10万元时结算为普通用户但身份不降级", async () => { assert.strictEqual(getSettlementLevel("PROVINCE", 9999999), "MEMBER"); });

test("季度键按上海时区计算", async () => {
  assert.strictEqual(getPeriodKey(new Date("2026-03-31T20:00:00.000Z")), "2026-Q2");
});

test("同一订单的业绩金额始终使用应付金额", async () => {
  const buyer = user("B"); const db = new MemoryDb(seedUsers(buyer));
  const value = order("pay-amount", buyer, 200000); value.goodsAmountFen = 100000;
  await recordPerformanceIfNeeded({ db, order: value });
  assert.strictEqual(db.rows("performanceRecords")[0].performanceFen, 200000);
});

test("事务失败不会留下半条业绩关系", async () => {
  const buyer = user("B"); const db = new MemoryDb(seedUsers(buyer), { failOnAdd: "agentProfiles" });
  await assert.rejects(() => recordPerformanceIfNeeded({ db, order: order("rollback", buyer, 100000) }), /forced failure/);
  assert.strictEqual(db.rows("performanceRecords").length, 0); assert.strictEqual(db.rows("agentProfiles").length, 0);
});

test("中间 INACTIVE 成员不获新增业绩，但祖先链与更上级业绩保持", async () => {
  const a = user("A"); const b = user("B", "A"); const c = Object.assign(user("C", "B"), { participantStatus: "INACTIVE" }); const g = user("G", "C");
  const db = new MemoryDb(seedUsers(a, b, c, g));
  await recordPerformanceIfNeeded({ db, order: order("inactive-middle", g, 100000) });
  const record = db.rows("performanceRecords")[0];
  assert.deepStrictEqual(record.ancestorUserIds, ["C", "B", "A"]);
  assert.strictEqual(profileOf(db, "C"), undefined);
  assert.strictEqual(profileOf(db, "B").cumulativeDownlinePerformanceFen, 100000);
  assert.strictEqual(profileOf(db, "A").cumulativeDownlinePerformanceFen, 100000);
});

test("INACTIVE 本人无法从订单入口创建新的有效业务", async () => {
  const inactive = Object.assign(user("INACTIVE_BUYER"), { participantStatus: "INACTIVE" });
  const db = new MemoryDb(seedUsers(inactive));
  const api = loadOrderApi(db, inactive);
  const result = await api.main({ action: "createOrder", clientRequestId: "inactive-order" });
  assert.strictEqual(result.success, false);
  assert.strictEqual(result.code, "PARTICIPANT_INACTIVE");
  assert.strictEqual(db.rows("orders").length, 0);
});

test("record-performance uses a bounded five-attempt policy", async () => {
  assert.strictEqual(PERFORMANCE_TRANSACTION_MAX_ATTEMPTS, 5);
});

test("receive-order uses the bounded performance transaction policy", async () => {
  const source = require("fs").readFileSync(path.join(ROOT, "cloudfunctions", "orderApi", "index.js"), "utf8");
  assert.match(source, /step: "receive-order", maxAttempts: PERFORMANCE_TRANSACTION_MAX_ATTEMPTS/);
});

for (const failureCount of [1, 2, 3, 4]) {
  test(`record-performance recovers after ${failureCount} commit conflict${failureCount === 1 ? "" : "s"}`, async () => {
    const buyer = user("B");
    const db = new MemoryDb(seedUsers(buyer), { transactionFailures: Array(failureCount).fill("TransactionBusy") });
    await recordPerformanceIfNeeded({ db, order: order(`retry-${failureCount}`, buyer, 100), transactionRetryOptions: { sleep: async () => {}, random: () => 0, logger: null } });
    assert.strictEqual(db.transactionAttempts, failureCount + 1);
    assert.strictEqual(db.rows("performanceRecords").length, 1);
    assert.strictEqual(profileOf(db, "B").cumulativePersonalPerformanceFen, 100);
  });
}

test("fifth transaction failure leaves no partial performance state", async () => {
  const buyer = user("B");
  const db = new MemoryDb(seedUsers(buyer), { transactionFailures: Array(5).fill("TransactionBusy") });
  await assert.rejects(
    () => recordPerformanceIfNeeded({ db, order: order("retry-exhausted", buyer, 100), transactionRetryOptions: { sleep: async () => {}, random: () => 0, logger: null } }),
    (error) => error.code === "TRANSACTION_BUSY" && error.transactionStep === "record-performance"
  );
  assert.strictEqual(db.rows("performanceRecords").length, 0);
  assert.strictEqual(db.rows("agentProfiles").length, 0);
  assert.strictEqual(db.rows("quarterlyPerformance").length, 0);
  assert.strictEqual(db.rows("agentLevelRecords").length, 0);
});

test("two sequential orders on one ancestor chain aggregate exactly once each", async () => {
  const parent = user("A"); const buyer = user("B", "A"); const db = new MemoryDb(seedUsers(parent, buyer));
  await recordPerformanceIfNeeded({ db, order: order("hot-1", buyer, 9999999) });
  await recordPerformanceIfNeeded({ db, order: order("hot-2", buyer, 1) });
  assert.strictEqual(db.rows("performanceRecords").length, 2);
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeDownlinePerformanceFen, 10000000);
  assert.strictEqual(db.rows("quarterlyPerformance").filter((item) => item.userId === "A").length, 1);
  assert.strictEqual(db.rows("agentLevelRecords").filter((item) => item.userId === "A").length, 1);
});

test("two concurrent orders on one ancestor chain recover from a transient conflict", async () => {
  const parent = user("A"); const buyer = user("B", "A"); const db = new ConcurrentDb(seedUsers(parent, buyer));
  const retryOptions = { sleep: () => new Promise((resolve) => setTimeout(resolve, 1)), random: () => 0, logger: null };
  await Promise.all([
    recordPerformanceIfNeeded({ db, order: order("concurrent-1", buyer, 40), transactionRetryOptions: retryOptions }),
    recordPerformanceIfNeeded({ db, order: order("concurrent-2", buyer, 60), transactionRetryOptions: retryOptions })
  ]);
  assert.ok(db.concurrentConflicts >= 1);
  assert.strictEqual(db.rows("performanceRecords").length, 2);
  assert.strictEqual(profileOf(db, "A").cumulativeUpgradeDownlinePerformanceFen, 100);
  const quarterly = db.rows("quarterlyPerformance").find((item) => item.userId === "A");
  assert.strictEqual(quarterly.teamPerformanceFen, 100);
});

test("retrying an already committed order does not duplicate any aggregate", async () => {
  const parent = user("A"); const buyer = user("B", "A"); const db = new MemoryDb(seedUsers(parent, buyer)); const value = order("committed", buyer, 100);
  await recordPerformanceIfNeeded({ db, order: value });
  const before = clone(db.state);
  const repeated = await recordPerformanceIfNeeded({ db, order: value });
  assert.strictEqual(repeated.alreadyExists, true);
  assert.deepStrictEqual(db.state, before);
});

test("inactive MEMBER evaluator returns an explicit no-op contract", async () => {
  const inactive = user("I", "", "INACTIVE"); const db = new MemoryDb(Object.assign(seedUsers(inactive), { agentProfiles: [profile("I", "MEMBER")] }));
  const result = await evaluateIdentityUpgrade({ db, userId: "I" });
  assert.deepStrictEqual(result, { userId: "I", participantStatus: "INACTIVE", identityLevel: "MEMBER", settlementLevel: "MEMBER", upgraded: false, reason: "PARTICIPANT_INACTIVE", levelRecordId: "" });
  assert.strictEqual(db.transactionAttempts, 0); assert.strictEqual(db.rows("agentLevelRecords").length, 0);
});

test("inactive DISTRICT never upgrades to CITY", async () => {
  const inactive = user("I", "", "INACTIVE"); const value = Object.assign(profile("I", "DISTRICT"), { cumulativeUpgradeDownlinePerformanceFen: 100000000 });
  const db = new MemoryDb(Object.assign(seedUsers(inactive), { agentProfiles: [value] })); const result = await evaluateIdentityUpgrade({ db, userId: "I" });
  assert.strictEqual(result.identityLevel, "DISTRICT"); assert.strictEqual(result.upgraded, false); assert.strictEqual(db.rows("agentLevelRecords").length, 0);
});

test("inactive CITY never upgrades to PROVINCE with three direct CITY users", async () => {
  const inactive = user("I", "", "INACTIVE"); const children = [user("C1", "I"), user("C2", "I"), user("C3", "I")];
  const db = new MemoryDb(Object.assign(seedUsers(inactive, ...children), { agentProfiles: [profile("I", "CITY"), profile("C1", "CITY"), profile("C2", "CITY"), profile("C3", "CITY")] }));
  const result = await evaluateIdentityUpgrade({ db, userId: "I" });
  assert.strictEqual(result.identityLevel, "CITY"); assert.strictEqual(result.upgraded, false); assert.strictEqual(db.transactionAttempts, 0);
});

for (const amount of [10000000, 100000000]) {
  test(`inactive MEMBER with ${amount} fen team performance remains MEMBER`, async () => {
    const inactive = user("I", "", "INACTIVE"); const value = Object.assign(profile("I", "MEMBER"), { cumulativeUpgradeDownlinePerformanceFen: amount });
    const db = new MemoryDb(Object.assign(seedUsers(inactive), { agentProfiles: [value] })); await evaluateIdentityUpgrade({ db, userId: "I" });
    assert.strictEqual(profileOf(db, "I").identityLevel, "MEMBER"); assert.strictEqual(db.rows("agentLevelRecords").length, 0);
  });
}

test("inactive evaluator does not modify settlement level or profile fields", async () => {
  const inactive = user("I", "", "INACTIVE"); const value = Object.assign(profile("I", "DISTRICT"), { settlementLevel: "DISTRICT", cumulativeUpgradeDownlinePerformanceFen: 100000000 });
  const db = new MemoryDb(Object.assign(seedUsers(inactive), { agentProfiles: [value] })); const before = db.rows("agentProfiles");
  const result = await evaluateIdentityUpgrade({ db, userId: "I" });
  assert.strictEqual(result.settlementLevel, "DISTRICT"); assert.deepStrictEqual(db.rows("agentProfiles"), before); assert.strictEqual(db.rows("quarterlyPerformance").length, 0);
});

test("PROVINCE evaluator returns an explicit highest-level no-op", async () => {
  const province = user("P"); const db = new MemoryDb(Object.assign(seedUsers(province), { agentProfiles: [profile("P", "PROVINCE")] }));
  const result = await evaluateIdentityUpgrade({ db, userId: "P" });
  assert.strictEqual(result.upgraded, false); assert.strictEqual(result.reason, "ALREADY_HIGHEST_LEVEL"); assert.strictEqual(result.identityLevel, "PROVINCE");
});

test("active unmet evaluator returns an explicit requirements no-op", async () => {
  const member = user("M"); const db = new MemoryDb(Object.assign(seedUsers(member), { agentProfiles: [profile("M", "MEMBER")] }));
  const result = await evaluateIdentityUpgrade({ db, userId: "M" });
  assert.strictEqual(result.upgraded, false); assert.strictEqual(result.reason, "REQUIREMENTS_NOT_MET"); assert.strictEqual(result.identityLevel, "MEMBER");
});

test("evaluator accepts the CloudBase direct transaction result contract", async () => {
  const member = user("M"); const db = new MemoryDb(Object.assign(seedUsers(member), { agentProfiles: [profile("M", "MEMBER")] }));
  const wrappedRunTransaction = db.runTransaction.bind(db);
  db.runTransaction = async (callback) => (await wrappedRunTransaction(callback)).result;
  const result = await evaluateIdentityUpgrade({ db, userId: "M" });
  assert.strictEqual(result.upgraded, false); assert.strictEqual(result.reason, "REQUIREMENTS_NOT_MET"); assert.strictEqual(result.identityLevel, "MEMBER");
});

test("active upgrade returns a structured upgraded result", async () => {
  const member = user("M"); const value = Object.assign(profile("M", "MEMBER"), { cumulativeUpgradeDownlinePerformanceFen: 10000000 });
  const db = new MemoryDb(Object.assign(seedUsers(member), { agentProfiles: [value] })); const result = await evaluateIdentityUpgrade({ db, userId: "M" });
  assert.strictEqual(result.upgraded, true); assert.strictEqual(result.reason, "UPGRADED"); assert.strictEqual(result.fromLevel, "MEMBER"); assert.strictEqual(result.toLevel, "DISTRICT"); assert.ok(result.levelRecordId);
});

test("missing evaluator user remains an explicit error", async () => {
  const db = new MemoryDb(seedUsers());
  await assert.rejects(() => evaluateIdentityUpgrade({ db, userId: "MISSING" }), (error) => error.code === "IDENTITY_UPGRADE_USER_NOT_FOUND");
});

(async () => {
  let passed = 0;
  for (const item of cases) {
    try { await item.run(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`); }
  }
  console.log(`\nAgent performance tests: ${passed}/${cases.length} passed`);
  process.exitCode = passed === cases.length ? 0 : 1;
})();
