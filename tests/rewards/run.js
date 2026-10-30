const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const ROOT = path.resolve(__dirname, "..", "..");
const { recordRewardsIfEligible } = require(path.join(ROOT, "cloudfunctions", "shared", "reward-service"));
const { PROCESSING_LEASE_MS, normalizeRewardProcessing, processOrderRewards, beginProcessing, failProcessing } = require(path.join(ROOT, "cloudfunctions", "shared", "order-reward-processing"));
const { normalizeTransactionErrorCode, runTransactionWithRetry } = require(path.join(ROOT, "cloudfunctions", "shared", "transaction-retry"));
const { calculateQuarterSettlementPreview } = require(path.join(ROOT, "cloudfunctions", "shared", "quarter-settlement"));
const { bindReferralIfEligible } = require(path.join(ROOT, "cloudfunctions", "adminOrderApi", "referral"));
const { singleRewardConfig } = require(path.join(ROOT, "cloudfunctions", "shared", "product-model"));

function clone(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") return Object.keys(value).reduce((result, key) => { result[key] = clone(value[key]); return result; }, {});
  return value;
}
function matches(row, query) {
  return Object.keys(query || {}).every((key) => {
    const expected = query[key]; const actual = row[key];
    if (!expected || !expected.__ops) return actual === expected;
    return expected.__ops.every((item) => {
      if (item.type === "in") return item.value.includes(actual);
      if (item.type === "gte") return actual >= item.value;
      if (item.type === "lte") return actual <= item.value;
      return false;
    });
  });
}

function commandCondition(type, value) {
  return { __ops: [{ type, value }], and(other) { return { __ops: this.__ops.concat(other.__ops || []) }; } };
}

function applyUpdate(db, row, data) {
  const next = Object.assign({}, row);
  Object.keys(data || {}).forEach((key) => {
    const value = data[key];
    const wholeSet = value && value.__wholeObjectSet === true;
    const plainObject = value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
    if (db.strictNullObjectUpdates && row[key] === null && plainObject && !wholeSet) {
      const error = new Error(`PathNotViable: Cannot create nested fields in ${key}: null`);
      error.code = "PathNotViable";
      throw error;
    }
    next[key] = clone(wholeSet ? value.value : value);
  });
  return next;
}

class Query {
  constructor(db, state, name, query) { this.db = db; this.state = state; this.name = name; this.query = query || {}; this.take = null; this.offset = 0; }
  where(query) { return new Query(this.db, this.state, this.name, Object.assign({}, this.query, query)); }
  limit(value) { this.take = value; return this; }
  skip(value) { this.offset = value; return this; }
  orderBy(key, direction) { this.sortKey = key; this.sortDirection = direction; return this; }
  rows() {
    const rows = (this.state[this.name] || []).filter((row) => matches(row, this.query)).slice();
    if (this.sortKey) rows.sort((left, right) => (left[this.sortKey] > right[this.sortKey] ? 1 : left[this.sortKey] < right[this.sortKey] ? -1 : 0) * (this.sortDirection === "desc" ? -1 : 1));
    const paged = rows.slice(this.offset);
    return this.take === null ? paged : paged.slice(0, this.take);
  }
  async get() { return { data: clone(this.rows()) }; }
  async count() { return { total: (this.state[this.name] || []).filter((row) => matches(row, this.query)).length }; }
  async update({ data }) {
    const rows = this.state[this.name] || []; let updated = 0;
    rows.forEach((row, index) => { if (matches(row, this.query)) { rows[index] = applyUpdate(this.db, row, data); updated += 1; } });
    return { stats: { updated } };
  }
}
class Collection extends Query {
  constructor(db, state, name) { super(db, state, name, {}); }
  where(query) { return new Query(this.db, this.state, this.name, query); }
  doc(id) { return { update: async ({ data }) => { const rows = this.state[this.name] || []; const index = rows.findIndex((row) => row._id === id); if (index < 0) throw new Error(`missing ${this.name}/${id}`); rows[index] = applyUpdate(this.db, rows[index], data); return { stats: { updated: 1 } }; }, remove: async () => { const rows = this.state[this.name] || []; const index = rows.findIndex((row) => row._id === id); if (index >= 0) rows.splice(index, 1); return { stats: { removed: index >= 0 ? 1 : 0 } }; } }; }
  async add({ data }) { if (this.db.failOnAdd === this.name) throw new Error(`forced add failure for ${this.name}`); const rows = this.state[this.name] || (this.state[this.name] = []); const id = data._id || `${this.name}_${++this.db.nextId}`; rows.push(Object.assign({ _id: id }, clone(data))); return { _id: id }; }
}
class MemoryDb {
  constructor(seed, options) { this.state = clone(seed || {}); this.nextId = 0; this.failOnAdd = options && options.failOnAdd; this.strictNullObjectUpdates = Boolean(options && options.strictNullObjectUpdates); this.transactionCalls = 0; this.busyOnTransactionCalls = new Set(options && options.busyOnTransactionCalls || []); this.conflictOnTransactionCalls = new Set(options && options.conflictOnTransactionCalls || []); this.transactionTail = Promise.resolve(); }
  collection(name) { return new Collection(this, this.state, name); }
  get command() { return { in: (value) => commandCondition("in", value), gte: (value) => commandCondition("gte", value), lte: (value) => commandCondition("lte", value), set: (value) => ({ __wholeObjectSet: true, value: clone(value) }) }; }
  serverDate() { return new Date("2026-08-21T00:00:00.000Z"); }
  async runTransaction(callback) { const previous = this.transactionTail; let release; this.transactionTail = new Promise((resolve) => { release = resolve; }); await previous; try { this.transactionCalls += 1; if (this.busyOnTransactionCalls.has(this.transactionCalls)) { const error = new Error("[ResourceUnavailable.TransactionBusy] Transaction is busy"); error.code = -501001; throw error; } if (this.conflictOnTransactionCalls.has(this.transactionCalls)) { const error = new Error("[ResourceUnavailable.TransactionConflict] Transaction is conflict, maybe resource operated by others"); error.code = -501001; throw error; } const state = clone(this.state); const result = await callback({ collection: (name) => new Collection(this, state, name) }); this.state = state; return { result }; } finally { release(); } }
  rows(name) { return clone(this.state[name] || []); }
}

function user(id, referrerUserId) { return { _id: id, openid: `TEST_REWARD_${id}`, referrerUserId: referrerUserId || "" }; }
function region(level, province, city, userId) { return { _id: level === "CITY" ? `CITY:${province}:${city}` : `PROVINCE:${province}`, regionLevel: level, provinceCode: province, cityCode: city || "", userId, status: "ACTIVE" }; }
function order(id, buyer, priceFen, config) {
  return {
    _id: id, orderNo: `TEST_REWARD_${id}`, openid: buyer.openid, status: "RECEIVED", businessType: "PACKAGE_ORDER", productType: "PACKAGE",
    packageCode: priceFen === 999900 ? "PRINCIPAL" : "PARTNER", payAmountFen: priceFen,
    addressSnapshot: { province: "河北省", city: "唐山市" },
    rewardConfigSnapshot: Object.assign({ directCycleEligible: true, rewardBaseFen: priceFen, cityRegionRewardFen: priceFen === 999900 ? 2000 : 3000, provinceRegionRewardFen: priceFen === 999900 ? 5000 : 6000 }, config || {})
  };
}
function dbWith(seed, options) { return new MemoryDb(Object.assign({ users: [], rewardLedgers: [], directRewardSequences: [], regionAgents: [], wallets: [], walletRecords: [], adminAuditLogs: [] }, seed || {}), options); }
function ledgers(db, type) { return db.rows("rewardLedgers").filter((item) => !type || item.rewardType === type); }
function loadOrderApi(db, identity) {
  const target = path.join(ROOT, "cloudfunctions", "orderApi", "index.js");
  delete require.cache[require.resolve(target)];
  const cloud = { DYNAMIC_CURRENT_ENV: "test", init() {}, database() { return db; }, getWXContext() { return { OPENID: identity.openid }; } };
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) { return request === "wx-server-sdk" ? cloud : originalRequire.apply(this, arguments); };
  try { return require(target); } finally { Module.prototype.require = originalRequire; }
}
function loadAdminRewardApi(db, identity) {
  const target = path.join(ROOT, "cloudfunctions", "adminRewardApi", "index.js");
  const identityTarget = path.join(ROOT, "cloudfunctions", "adminRewardApi", "adminIdentity.js");
  delete require.cache[require.resolve(target)]; delete require.cache[require.resolve(identityTarget)];
  const cloud = { DYNAMIC_CURRENT_ENV: "test", init() {}, database() { return db; } };
  const tcb = { SYMBOL_DEFAULT_ENV: "test", init() { return { auth() { return { getUserInfo() { return identity || {}; } }; } }; } };
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) {
    if (request === "wx-server-sdk") return cloud;
    if (request === "@cloudbase/node-sdk") return tcb;
    return originalRequire.apply(this, arguments);
  };
  try { return require(target); } finally { Module.prototype.require = originalRequire; }
}
function loadWalletApi(db, identity) {
  const target = path.join(ROOT, "cloudfunctions", "walletApi", "index.js");
  delete require.cache[require.resolve(target)];
  const cloud = { DYNAMIC_CURRENT_ENV: "test", init() {}, database() { return db; }, getWXContext() { return { OPENID: identity.openid }; } };
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) { return request === "wx-server-sdk" ? cloud : originalRequire.apply(this, arguments); };
  try { return require(target); } finally { Module.prototype.require = originalRequire; }
}
const cases = [];
function test(name, run) { cases.push({ name, run }); }

test("直属第1、2、3、4单按20/30/50/20循环", async () => {
  const a = user("A"); const b = user("B", "A"); const db = dbWith({ users: [a, b] });
  for (let index = 1; index <= 4; index += 1) await recordRewardsIfEligible({ db, order: order(`direct-${index}`, b, 999900) });
  const values = ledgers(db, "DIRECT_REWARD");
  assert.deepStrictEqual(values.map((item) => item.directOrderIndex), [1, 2, 3, 4]);
  assert.deepStrictEqual(values.map((item) => item.amountFen), [199980, 299970, 499950, 199980]);
});

test("9999套餐分别产生市代20元和省代50元", async () => {
  const buyer = user("B"); const db = dbWith({ users: [buyer], regionAgents: [region("CITY", "河北省", "唐山市", "CITY_A"), region("PROVINCE", "河北省", "", "PROVINCE_A")] });
  await recordRewardsIfEligible({ db, order: order("principal-region", buyer, 999900) });
  assert.strictEqual(ledgers(db, "CITY_REWARD")[0].amountFen, 2000);
  assert.strictEqual(ledgers(db, "PROVINCE_REWARD")[0].amountFen, 5000);
});

test("19999套餐分别产生市代30元和省代60元", async () => {
  const buyer = user("B"); const db = dbWith({ users: [buyer], regionAgents: [region("CITY", "河北省", "唐山市", "CITY_A"), region("PROVINCE", "河北省", "", "PROVINCE_A")] });
  await recordRewardsIfEligible({ db, order: order("partner-region", buyer, 1999900) });
  assert.strictEqual(ledgers(db, "CITY_REWARD")[0].amountFen, 3000);
  assert.strictEqual(ledgers(db, "PROVINCE_REWARD")[0].amountFen, 6000);
});

test("同一订单允许市省两类区域奖励同时存在", async () => {
  const buyer = user("B"); const db = dbWith({ users: [buyer], regionAgents: [region("CITY", "河北省", "唐山市", "CITY_A"), region("PROVINCE", "河北省", "", "PROVINCE_A")] });
  await recordRewardsIfEligible({ db, order: order("both-regions", buyer, 999900) });
  assert.deepStrictEqual(ledgers(db).map((item) => item.rewardType).sort(), ["CITY_REWARD", "PROVINCE_REWARD"]);
});

test("重复完成处理不会重复写奖励账本", async () => {
  const a = user("A"); const b = user("B", "A"); const value = order("repeat", b, 999900);
  const db = dbWith({ users: [a, b], regionAgents: [region("CITY", "河北省", "唐山市", "CITY_A")] });
  const first = await recordRewardsIfEligible({ db, order: value });
  const repeated = await recordRewardsIfEligible({ db, order: value });
  assert.strictEqual(first.created.length, 2);
  assert.strictEqual(repeated.created.length, 0);
  assert.strictEqual(ledgers(db).length, 2);
});

test("重复confirmReceipt不重复产生奖励账本", async () => {
  const a = user("A"); const b = user("B", "A"); const value = order("confirm-receipt", b, 999900); value.status = "SHIPPED";
  const db = dbWith({ orders: [value], users: [a, b], performanceRecords: [], agentProfiles: [], agentLevelRecords: [], quarterlyPerformance: [], systemSettings: [], regionAgents: [region("CITY", "河北省", "唐山市", "CITY_A"), region("PROVINCE", "河北省", "", "PROVINCE_A")] });
  const api = loadOrderApi(db, b);
  const first = await api.main({ action: "confirmReceipt", orderId: value._id });
  const repeated = await api.main({ action: "confirmReceipt", orderId: value._id });
  assert.strictEqual(first.success, true);
  assert.strictEqual(repeated.success, false);
  assert.strictEqual(ledgers(db).length, 3);
});

test("无推荐人不产生直属奖励", async () => {
  const buyer = user("B"); const db = dbWith({ users: [buyer] });
  await recordRewardsIfEligible({ db, order: order("no-referrer", buyer, 999900) });
  assert.strictEqual(ledgers(db, "DIRECT_REWARD").length, 0);
});

test("无区域负责人不产生区域奖励", async () => {
  const buyer = user("B"); const db = dbWith({ users: [buyer] });
  await recordRewardsIfEligible({ db, order: order("no-region", buyer, 999900) });
  assert.strictEqual(ledgers(db, "CITY_REWARD").length, 0);
  assert.strictEqual(ledgers(db, "PROVINCE_REWARD").length, 0);
});

test("非套餐订单与未完成订单不会产生奖励", async () => {
  const buyer = user("B"); const db = dbWith({ users: [buyer] }); const value = order("single", buyer, 999900);
  value.productType = "SINGLE"; value.businessType = "PRODUCT_ORDER";
  value.rewardConfigSnapshot = singleRewardConfig();
  assert.strictEqual((await recordRewardsIfEligible({ db, order: value })).eligible, false);
  value.status = "SHIPPED";
  await assert.rejects(() => recordRewardsIfEligible({ db, order: value }), /ORDER_NOT_RECEIVED/);
});

test("确认收货路径已接入可恢复奖励处理，管理员补偿接口存在", () => {
  const orderApi = fs.readFileSync(path.join(ROOT, "cloudfunctions", "orderApi", "index.js"), "utf8");
  const adminApi = fs.readFileSync(path.join(ROOT, "cloudfunctions", "adminRewardApi", "index.js"), "utf8");
  assert.match(orderApi, /processOrderRewards\(\{ db, orderId: order\._id, performanceAlreadyRecorded: true \}\)/);
  assert.match(adminApi, /retryIncompleteOrderRewards/);
  assert.match(adminApi, /await assertAdmin\(context\)/);
});

test("奖励流水支持管理员分页查询和详情查看", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "U1", nickname: "测试奖励用户", phone: "13800138000" }],
    orders: [{ _id: "O1", orderNo: "TEST_REWARD_ORDER_1", payAmountFen: 999900, status: "RECEIVED" }],
    rewardLedgers: [
      { _id: "L1", userId: "U1", sourceOrderId: "O1", sourceOrderNo: "TEST_REWARD_ORDER_1", rewardType: "DIRECT_REWARD", amountFen: 199980, status: "PENDING", description: "直属推荐奖励", createdAt: new Date("2026-08-20T00:00:00.000Z"), ruleSnapshot: { rewardBaseFen: 999900, rateBps: 2000 } },
      { _id: "L2", userId: "U1", sourceOrderId: "O1", sourceOrderNo: "TEST_REWARD_ORDER_1", rewardType: "CITY_REWARD", amountFen: 2000, status: "PENDING", description: "市级区域奖励", createdAt: new Date("2026-08-21T00:00:00.000Z"), ruleSnapshot: { cityRegionRewardFen: 2000 } }
    ]
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const list = await api.main({ action: "listRewardLedgers", page: 1, pageSize: 1, status: "PENDING" });
  assert.strictEqual(list.success, true);
  assert.strictEqual(list.data.total, 2);
  assert.strictEqual(list.data.list.length, 1);
  assert.strictEqual(list.data.list[0].user.nickname, "测试奖励用户");
  const filtered = await api.main({ action: "listRewardLedgers", page: 1, pageSize: 20, startDate: "2026-08-21", endDate: "2026-08-21" });
  assert.strictEqual(filtered.data.total, 1);
  assert.strictEqual(filtered.data.list[0]._id, "L2");
  const detail = await api.main({ action: "getRewardLedgerDetail", ledgerId: "L1" });
  assert.strictEqual(detail.success, true);
  assert.strictEqual(detail.data.order.payAmountFen, 999900);
  assert.strictEqual(detail.data.ledger.rewardType, "DIRECT_REWARD");
});

test("管理员新增区域负责人会写审计日志且重复有效区域被拒绝", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "CITY_A", nickname: "负责人甲" }, { _id: "CITY_B", nickname: "负责人乙" }],
    adminAuditLogs: []
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const first = await api.main({ action: "assignRegionAgent", regionLevel: "CITY", provinceCode: "河北省", cityCode: "唐山市", userId: "CITY_A" });
  assert.strictEqual(first.success, true);
  assert.strictEqual(db.rows("regionAgents")[0].status, "ACTIVE");
  assert.strictEqual(db.rows("adminAuditLogs")[0].action, "CREATE_REGION_AGENT");
  const duplicate = await api.main({ action: "assignRegionAgent", regionLevel: "CITY", provinceCode: "河北省", cityCode: "唐山市", userId: "CITY_B" });
  assert.strictEqual(duplicate.success, false);
  assert.strictEqual(duplicate.code, "REGION_ALREADY_ASSIGNED");
  const repeated = await api.main({ action: "assignRegionAgent", regionLevel: "CITY", provinceCode: "河北省", cityCode: "唐山市", userId: "CITY_A" });
  assert.strictEqual(repeated.code, "REGION_ALREADY_ASSIGNED");
});

test("管理员停用区域负责人保留历史并写停用审计", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    regionAgents: [region("PROVINCE", "河北省", "", "PROVINCE_A")],
    adminAuditLogs: []
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const result = await api.main({ action: "deactivateRegionAgent", regionLevel: "PROVINCE", provinceCode: "河北省" });
  assert.strictEqual(result.success, true);
  assert.strictEqual(db.rows("regionAgents")[0].status, "INACTIVE");
  assert.strictEqual(db.rows("adminAuditLogs")[0].action, "DISABLE_REGION_AGENT");
});

test("非管理员不能查询奖励流水或操作区域负责人", async () => {
  const db = dbWith({ systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }] });
  const api = loadAdminRewardApi(db, { uid: "not_admin" });
  const list = await api.main({ action: "listRewardLedgers", page: 1, pageSize: 20 });
  const assign = await api.main({ action: "assignRegionAgent", regionLevel: "PROVINCE", provinceCode: "河北省", userId: "USER_1" });
  assert.strictEqual(list.code, "ADMIN_FORBIDDEN");
  assert.strictEqual(assign.code, "ADMIN_FORBIDDEN");
});

function quarterly(periodKey, userId, settlementLevel, teamPerformanceFen, identityLevel) {
  return { _id: `QP_${periodKey}_${userId}`, periodKey, userId, identityLevelSnapshot: identityLevel || settlementLevel, settlementLevel, teamPerformanceFen, downlinePerformanceFen: teamPerformanceFen };
}

test("季度团队业绩按已有季度聚合计算", () => {
  const result = calculateQuarterSettlementPreview({
    periodKey: "2026-Q2",
    users: [{ _id: "A" }],
    agentProfiles: [{ userId: "A", identityLevel: "DISTRICT" }],
    quarterlyPerformance: [quarterly("2026-Q2", "A", "DISTRICT", 10000000)]
  });
  assert.strictEqual(result.length, 1);
  assert.strictEqual(result[0].finalPerformanceFen, 10000000);
  assert.strictEqual(result[0].rateBps, 300);
  assert.strictEqual(result[0].amountFen, 300000);
});

test("上级仅扣除最近合格下级团队业绩，避免多层重复扣减", () => {
  const result = calculateQuarterSettlementPreview({
    periodKey: "2026-Q2",
    users: [{ _id: "A" }, { _id: "B", referrerUserId: "A" }, { _id: "C", referrerUserId: "B" }],
    quarterlyPerformance: [
      quarterly("2026-Q2", "A", "PROVINCE", 1000000000),
      quarterly("2026-Q2", "B", "CITY", 300000000),
      quarterly("2026-Q2", "C", "DISTRICT", 100000000)
    ]
  });
  const a = result.find((item) => item.userId === "A");
  assert.deepStrictEqual(a.excludedDownlineUserIds, ["B"]);
  assert.strictEqual(a.excludedDownlinePerformanceFen, 300000000);
  assert.strictEqual(a.finalPerformanceFen, 700000000);
  assert.strictEqual(a.rateBps, 800);
  assert.strictEqual(a.amountFen, 56000000);
});

test("季度结算生成奖励流水并重复执行保持幂等", async () => {
  const periodKey = "2026-Q2";
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "A", nickname: "区代A" }],
    agentProfiles: [{ userId: "A", identityLevel: "DISTRICT" }],
    quarterlyPerformance: [quarterly(periodKey, "A", "DISTRICT", 10000000)],
    adminAuditLogs: []
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const first = await api.main({ action: "generateQuarterSettlement", periodKey });
  const repeated = await api.main({ action: "generateQuarterSettlement", periodKey });
  assert.strictEqual(first.success, true);
  assert.strictEqual(first.data.generated.length, 1);
  assert.strictEqual(repeated.data.generated.length, 0);
  assert.strictEqual(repeated.data.existing.length, 1);
  assert.strictEqual(db.rows("quarterSettlements").length, 1);
  const ledger = db.rows("rewardLedgers")[0];
  assert.strictEqual(ledger.rewardType, "TEAM_REWARD");
  assert.strictEqual(ledger.amountFen, 300000);
  assert.strictEqual(ledger.status, "PENDING");
  assert.strictEqual(db.rows("adminAuditLogs")[0].action, "GENERATE_QUARTER_SETTLEMENT");
});

test("无季度结算资格的用户不会生成季度奖励", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "A", nickname: "普通用户" }],
    quarterlyPerformance: [quarterly("2026-Q2", "A", "MEMBER", 50000000)]
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const result = await api.main({ action: "generateQuarterSettlement", periodKey: "2026-Q2" });
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.generated.length, 0);
  assert.strictEqual(db.rows("quarterSettlements").length, 0);
});

test("取消已生成季度结算会同步取消团队奖励并写审计", async () => {
  const periodKey = "2026-Q2";
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "A", nickname: "区代A" }],
    quarterlyPerformance: [quarterly(periodKey, "A", "DISTRICT", 10000000)],
    adminAuditLogs: []
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  await api.main({ action: "generateQuarterSettlement", periodKey });
  const settlementId = db.rows("quarterSettlements")[0]._id;
  const result = await api.main({ action: "cancelQuarterSettlement", settlementId });
  assert.strictEqual(result.success, true);
  assert.strictEqual(db.rows("quarterSettlements")[0].status, "CANCELLED");
  assert.strictEqual(db.rows("rewardLedgers")[0].status, "CANCELLED");
  assert.strictEqual(db.rows("adminAuditLogs").some((item) => item.action === "CANCEL_QUARTER_SETTLEMENT"), true);
});

test("非管理员不能预览或生成季度结算", async () => {
  const db = dbWith({ systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }] });
  const api = loadAdminRewardApi(db, { uid: "not_admin" });
  const preview = await api.main({ action: "previewQuarterSettlement", periodKey: "2026-Q2" });
  const generate = await api.main({ action: "generateQuarterSettlement", periodKey: "2026-Q2" });
  assert.strictEqual(preview.code, "ADMIN_FORBIDDEN");
  assert.strictEqual(generate.code, "ADMIN_FORBIDDEN");
});

test("奖励结算会原子写入钱包、不可变流水和审计记录", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "U1", nickname: "钱包用户" }],
    rewardLedgers: [{ _id: "L1", userId: "U1", rewardType: "DIRECT_REWARD", amountFen: 199980, status: "PENDING", description: "直属推荐奖励 第1单 20%" }]
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const result = await api.main({ action: "settleRewardLedger", ledgerId: "L1" });
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.created, true);
  assert.strictEqual(db.rows("rewardLedgers")[0].status, "SETTLED");
  assert.strictEqual(db.rows("wallets")[0].availableBalanceFen, 199980);
  assert.strictEqual(db.rows("wallets")[0].frozenBalanceFen, 0);
  const record = db.rows("walletRecords")[0];
  assert.deepStrictEqual({ type: record.recordType, direction: record.direction, before: record.beforeAvailableFen, after: record.afterAvailableFen, source: record.sourceId }, { type: "REWARD_SETTLE", direction: "IN", before: 0, after: 199980, source: "L1" });
  assert.strictEqual(record.idempotencyKey, "SETTLE_REWARD:L1");
  assert.strictEqual(db.rows("adminAuditLogs")[0].action, "SETTLE_REWARD_LEDGER");
});

test("重复结算同一奖励流水保持幂等且不会重复入账", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "U1" }],
    rewardLedgers: [{ _id: "L1", userId: "U1", rewardType: "CITY_REWARD", amountFen: 2000, status: "PENDING" }]
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const first = await api.main({ action: "settleRewardLedger", ledgerId: "L1" });
  const repeated = await api.main({ action: "settleRewardLedger", ledgerId: "L1" });
  assert.strictEqual(first.data.created, true);
  assert.strictEqual(repeated.success, true);
  assert.strictEqual(repeated.data.created, false);
  assert.strictEqual(db.rows("walletRecords").length, 1);
  assert.strictEqual(db.rows("wallets")[0].availableBalanceFen, 2000);
});

test("季度团队奖励结算后通过同一奖励流水进入钱包", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "U1" }],
    quarterSettlements: [{ _id: "QS1", userId: "U1", periodKey: "2026-Q2", status: "GENERATED" }],
    rewardLedgers: [{ _id: "L1", userId: "U1", sourceQuarterSettlementId: "QS1", rewardType: "TEAM_REWARD", amountFen: 300000, status: "PENDING" }]
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const result = await api.main({ action: "settleRewardLedger", ledgerId: "L1" });
  assert.strictEqual(result.success, true);
  assert.strictEqual(db.rows("wallets")[0].availableBalanceFen, 300000);
  assert.strictEqual(db.rows("quarterSettlements")[0].status, "SETTLED");
  assert.strictEqual(db.rows("walletRecords")[0].recordType, "REWARD_SETTLE");
});

test("管理员余额调整只通过流水变更余额并写入审计", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "U1" }]
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const income = await api.main({ action: "adjustWallet", userId: "U1", direction: "IN", amountFen: 5000, description: "人工补录", requestId: "adjust-in-1" });
  const expense = await api.main({ action: "adjustWallet", userId: "U1", direction: "OUT", amountFen: 1200, description: "账务更正", requestId: "adjust-out-1" });
  assert.strictEqual(income.success, true);
  assert.strictEqual(expense.success, true);
  assert.strictEqual(db.rows("wallets")[0].availableBalanceFen, 3800);
  const records = db.rows("walletRecords");
  assert.deepStrictEqual(records.map((item) => [item.recordType, item.direction, item.beforeAvailableFen, item.afterAvailableFen]), [["ADMIN_ADJUST", "IN", 0, 5000], ["ADMIN_ADJUST", "OUT", 5000, 3800]]);
  assert.strictEqual(db.rows("adminAuditLogs").filter((item) => item.action === "ADMIN_ADJUST_WALLET").length, 2);
});

test("非管理员不能结算奖励或调整钱包", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "U1" }],
    rewardLedgers: [{ _id: "L1", userId: "U1", rewardType: "DIRECT_REWARD", amountFen: 100, status: "PENDING" }]
  });
  const api = loadAdminRewardApi(db, { uid: "not_admin" });
  const settle = await api.main({ action: "settleRewardLedger", ledgerId: "L1" });
  const adjust = await api.main({ action: "adjustWallet", userId: "U1", direction: "IN", amountFen: 100, description: "test", requestId: "not-admin" });
  assert.strictEqual(settle.code, "ADMIN_FORBIDDEN");
  assert.strictEqual(adjust.code, "ADMIN_FORBIDDEN");
  assert.strictEqual(db.rows("wallets").length, 0);
});

test("钱包流水创建失败会回滚奖励状态与钱包余额", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "U1" }],
    rewardLedgers: [{ _id: "L1", userId: "U1", rewardType: "PROVINCE_REWARD", amountFen: 5000, status: "PENDING" }]
  }, { failOnAdd: "walletRecords" });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const result = await api.main({ action: "settleRewardLedger", ledgerId: "L1" });
  assert.strictEqual(result.success, false);
  assert.strictEqual(db.rows("rewardLedgers")[0].status, "PENDING");
  assert.strictEqual(db.rows("wallets").length, 0);
  assert.strictEqual(db.rows("walletRecords").length, 0);
});

function enabledWithdrawRules(minimumAmountFen, maximumAmountFen) {
  return { key: "withdrawRules", value: { enabled: true, minimumAmountFen: minimumAmountFen || 10000, maximumAmountFen: maximumAmountFen || 0 } };
}
function withdrawAccount() { return { payeeName: "测试用户", bankName: "中国工商银行", bankCardNo: "6222021234567890", phone: "13812344308", bankBranch: "北京朝阳支行" }; }
function externalPayment() { return { externalPaidAt: "2026-08-21T12:00:00+08:00", paymentMethod: "银行卡", externalPaymentReference: "BANK-20260821-001" }; }

test("用户提现申请会冻结可用余额并创建冻结流水", async () => {
  const currentUser = { _id: "U1", openid: "wallet_openid" };
  const db = dbWith({
    users: [currentUser],
    wallets: [{ _id: "WALLET:U1", userId: "U1", availableBalanceFen: 50000, frozenBalanceFen: 0 }],
    systemSettings: [enabledWithdrawRules(10000)]
  });
  const api = loadWalletApi(db, currentUser);
  const result = await api.main({ action: "applyWithdraw", amountFen: 20000, accountInfo: withdrawAccount(), clientRequestId: "apply-withdraw-001" });
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.created, true);
  assert.strictEqual(db.rows("withdrawRequests")[0].status, "PENDING");
  assert.strictEqual(db.rows("wallets")[0].availableBalanceFen, 30000);
  assert.strictEqual(db.rows("wallets")[0].frozenBalanceFen, 20000);
  const record = db.rows("walletRecords")[0];
  assert.deepStrictEqual([record.recordType, record.direction, record.beforeAvailableFen, record.afterAvailableFen, record.beforeFrozenFen, record.afterFrozenFen], ["WITHDRAW_FREEZE", "OUT", 50000, 30000, 0, 20000]);
});

test("余额不足和未开启提现规则会被服务端拒绝", async () => {
  const currentUser = { _id: "U1", openid: "wallet_openid" };
  const db = dbWith({ users: [currentUser], wallets: [{ _id: "WALLET:U1", userId: "U1", availableBalanceFen: 9999, frozenBalanceFen: 0 }], systemSettings: [enabledWithdrawRules(10000)] });
  const api = loadWalletApi(db, currentUser);
  const insufficient = await api.main({ action: "applyWithdraw", amountFen: 10000, accountInfo: withdrawAccount(), clientRequestId: "apply-withdraw-002" });
  assert.strictEqual(insufficient.code, "INSUFFICIENT_WALLET_BALANCE");
  db.state.systemSettings[0].value.enabled = false;
  const disabled = await api.main({ action: "applyWithdraw", amountFen: 100, accountInfo: withdrawAccount(), clientRequestId: "apply-withdraw-003" });
  assert.strictEqual(disabled.code, "WITHDRAW_DISABLED");
  assert.strictEqual(db.rows("withdrawRequests").length, 0);
});

test("结算申请服务端执行最低与单笔最高金额限制", async () => {
  const currentUser = { _id: "U1", openid: "wallet_limits" };
  const db = dbWith({ users: [currentUser], wallets: [{ _id: "WALLET:U1", userId: "U1", availableBalanceFen: 50000, frozenBalanceFen: 0 }], systemSettings: [enabledWithdrawRules(10000, 30000)] });
  const api = loadWalletApi(db, currentUser);
  const tooSmall = await api.main({ action: "applyWithdraw", amountFen: 9999, accountInfo: withdrawAccount(), clientRequestId: "limit-small-001" });
  const tooLarge = await api.main({ action: "applyWithdraw", amountFen: 30001, accountInfo: withdrawAccount(), clientRequestId: "limit-large-001" });
  assert.strictEqual(tooSmall.code, "WITHDRAW_AMOUNT_TOO_SMALL");
  assert.strictEqual(tooLarge.code, "WITHDRAW_AMOUNT_TOO_LARGE");
  assert.strictEqual(db.rows("withdrawRequests").length, 0);
  assert.deepStrictEqual([db.rows("wallets")[0].availableBalanceFen, db.rows("wallets")[0].frozenBalanceFen], [50000, 0]);
});

test("审核通过后确认打款只扣减冻结金额并生成完成流水", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }, enabledWithdrawRules(10000)],
    users: [{ _id: "U1", openid: "wallet_openid" }],
    wallets: [{ _id: "WALLET:U1", userId: "U1", availableBalanceFen: 30000, frozenBalanceFen: 20000 }],
    withdrawRequests: [{ _id: "WD1", userId: "U1", amountFen: 20000, status: "PENDING", walletRecordIds: ["freeze_1"], accountInfoSnapshot: withdrawAccount() }],
    walletRecords: [{ _id: "freeze_1", idempotencyKey: "WITHDRAW_FREEZE:WD1", walletId: "WALLET:U1" }]
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const review = await api.main({ action: "startWithdrawReview", withdrawId: "WD1" });
  const approve = await api.main({ action: "approveWithdraw", withdrawId: "WD1", auditRemark: "资料核验通过" });
  assert.strictEqual(db.rows("withdrawRequests")[0].status, "APPROVED");
  assert.strictEqual(db.rows("wallets")[0].frozenBalanceFen, 20000);
  const paid = await api.main(Object.assign({ action: "markWithdrawPaid", withdrawId: "WD1", auditRemark: "已完成线下打款" }, externalPayment()));
  assert.strictEqual(review.success, true);
  assert.strictEqual(approve.success, true);
  assert.strictEqual(paid.success, true);
  assert.strictEqual(db.rows("withdrawRequests")[0].status, "PAID");
  assert.strictEqual(db.rows("withdrawRequests")[0].externalPaymentReference, "BANK-20260821-001");
  assert.deepStrictEqual([db.rows("wallets")[0].availableBalanceFen, db.rows("wallets")[0].frozenBalanceFen], [30000, 0]);
  const complete = db.rows("walletRecords").find((item) => item.recordType === "WITHDRAW_COMPLETE");
  assert.deepStrictEqual([complete.direction, complete.beforeAvailableFen, complete.afterAvailableFen, complete.beforeFrozenFen, complete.afterFrozenFen], ["OUT", 30000, 30000, 20000, 0]);
  assert.strictEqual(db.rows("adminAuditLogs").filter((item) => /WITHDRAW/.test(item.action)).length, 3);
});

test("拒绝提现会释放冻结余额并记录释放流水", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }, enabledWithdrawRules(10000)],
    users: [{ _id: "U1" }],
    wallets: [{ _id: "WALLET:U1", userId: "U1", availableBalanceFen: 10000, frozenBalanceFen: 20000 }],
    withdrawRequests: [{ _id: "WD1", userId: "U1", amountFen: 20000, status: "UNDER_REVIEW", walletRecordIds: [] }]
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const result = await api.main({ action: "rejectWithdraw", withdrawId: "WD1", auditRemark: "收款信息不完整" });
  assert.strictEqual(result.success, true);
  assert.strictEqual(db.rows("withdrawRequests")[0].status, "REJECTED");
  assert.deepStrictEqual([db.rows("wallets")[0].availableBalanceFen, db.rows("wallets")[0].frozenBalanceFen], [30000, 0]);
  assert.strictEqual(db.rows("walletRecords")[0].recordType, "WITHDRAW_RELEASE");
  assert.strictEqual(db.rows("adminAuditLogs")[0].action, "REJECT_WITHDRAW");
});

test("提现申请和审核重复调用保持幂等", async () => {
  const currentUser = { _id: "U1", openid: "wallet_openid" };
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }, enabledWithdrawRules(10000)],
    users: [currentUser], wallets: [{ _id: "WALLET:U1", userId: "U1", availableBalanceFen: 50000, frozenBalanceFen: 0 }]
  });
  const userApi = loadWalletApi(db, currentUser);
  const first = await userApi.main({ action: "applyWithdraw", amountFen: 10000, accountInfo: withdrawAccount(), clientRequestId: "apply-withdraw-004" });
  const repeated = await userApi.main({ action: "applyWithdraw", amountFen: 10000, accountInfo: withdrawAccount(), clientRequestId: "apply-withdraw-004" });
  const adminApi = loadAdminRewardApi(db, { uid: "reward_admin" });
  const review = await adminApi.main({ action: "startWithdrawReview", withdrawId: first.data.request._id });
  const repeatedReview = await adminApi.main({ action: "startWithdrawReview", withdrawId: first.data.request._id });
  assert.strictEqual(first.data.created, true);
  assert.strictEqual(repeated.data.created, false);
  assert.strictEqual(review.data.created, true);
  assert.strictEqual(repeatedReview.data.created, false);
  assert.strictEqual(db.rows("walletRecords").length, 1);
  assert.strictEqual(db.rows("wallets")[0].availableBalanceFen, 40000);
});

test("重复确认外部打款不会重复扣减冻结金额或重复写审计", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "U1" }],
    wallets: [{ _id: "W1", userId: "U1", availableBalanceFen: 10000, frozenBalanceFen: 20000 }],
    withdrawRequests: [{ _id: "WD_REPEAT", userId: "U1", amountFen: 20000, status: "APPROVED", walletRecordIds: [], accountInfoSnapshot: withdrawAccount() }]
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const first = await api.main(Object.assign({ action: "markWithdrawPaid", withdrawId: "WD_REPEAT" }, externalPayment()));
  const repeated = await api.main(Object.assign({ action: "markWithdrawPaid", withdrawId: "WD_REPEAT" }, externalPayment()));
  assert.strictEqual(first.data.created, true);
  assert.strictEqual(repeated.data.created, false);
  assert.strictEqual(db.rows("walletRecords").filter((item) => item.recordType === "WITHDRAW_COMPLETE").length, 1);
  assert.strictEqual(db.rows("adminAuditLogs").filter((item) => item.action === "MARK_WITHDRAW_PAID").length, 1);
  assert.deepStrictEqual([db.rows("wallets")[0].availableBalanceFen, db.rows("wallets")[0].frozenBalanceFen], [10000, 0]);
});

test("普通用户不能调用管理员提现审核接口", async () => {
  const db = dbWith({ systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }] });
  const api = loadAdminRewardApi(db, { uid: "not_admin" });
  const result = await api.main({ action: "startWithdrawReview", withdrawId: "WD1" });
  assert.strictEqual(result.code, "ADMIN_FORBIDDEN");
});

test("提现冻结流水写入失败会回滚申请和钱包金额", async () => {
  const currentUser = { _id: "U1", openid: "wallet_openid" };
  const db = dbWith({
    users: [currentUser], wallets: [{ _id: "WALLET:U1", userId: "U1", availableBalanceFen: 50000, frozenBalanceFen: 0 }], systemSettings: [enabledWithdrawRules(10000)]
  }, { failOnAdd: "walletRecords" });
  const api = loadWalletApi(db, currentUser);
  const result = await api.main({ action: "applyWithdraw", amountFen: 10000, accountInfo: withdrawAccount(), clientRequestId: "apply-withdraw-005" });
  assert.strictEqual(result.success, false);
  assert.strictEqual(db.rows("withdrawRequests").length, 0);
  assert.deepStrictEqual([db.rows("wallets")[0].availableBalanceFen, db.rows("wallets")[0].frozenBalanceFen], [50000, 0]);
});

test("业务审计按订单串联奖励、钱包入账和关联提现申请", async () => {
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }],
    users: [{ _id: "A", nickname: "代理A" }],
    orders: [{ _id: "O1", orderNo: "TEST_AUDIT_ORDER", status: "RECEIVED", payAmountFen: 999900, packageName: "主理人方案" }],
    rewardLedgers: [{ _id: "L1", userId: "A", sourceOrderId: "O1", sourceOrderNo: "TEST_AUDIT_ORDER", rewardType: "DIRECT_REWARD", amountFen: 199980, status: "SETTLED", description: "直属奖励", createdAt: new Date("2026-08-21T00:00:00.000Z") }],
    walletRecords: [{ _id: "WR1", userId: "A", sourceType: "REWARD_LEDGER", sourceId: "L1", recordType: "REWARD_SETTLE", amountFen: 199980, createdAt: new Date("2026-08-21T01:00:00.000Z") }],
    withdrawRequests: [{ _id: "WD1", userId: "A", amountFen: 100000, status: "PAID", createdAt: new Date("2026-08-21T02:00:00.000Z") }]
  });
  const api = loadAdminRewardApi(db, { uid: "reward_admin" });
  const trail = await api.main({ action: "getBusinessAuditTrail", orderNo: "TEST_AUDIT_ORDER" });
  assert.strictEqual(trail.success, true);
  assert.strictEqual(trail.data.trails.length, 1);
  assert.strictEqual(trail.data.trails[0].walletRecords[0]._id, "WR1");
  assert.strictEqual(trail.data.trails[0].withdrawals[0]._id, "WD1");
  const exportResult = await api.main({ action: "exportRewardLedgers", status: "SETTLED" });
  assert.strictEqual(exportResult.success, true);
  assert.strictEqual(exportResult.data.list[0].user.nickname, "代理A");
});

test("业务审计和财务导出仅管理员可访问", async () => {
  const db = dbWith({ systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }] });
  const api = loadAdminRewardApi(db, { uid: "not_admin" });
  const audit = await api.main({ action: "getBusinessAuditTrail", orderNo: "TEST_AUDIT_ORDER" });
  const exportResult = await api.main({ action: "exportWalletRecords" });
  assert.strictEqual(audit.code, "ADMIN_FORBIDDEN");
  assert.strictEqual(exportResult.code, "ADMIN_FORBIDDEN");
});

test("隔离全链路：邀请码绑定、三次完成订单、奖励入账与提现完成", async () => {
  const a = Object.assign(user("A"), { status: "active", identityLevel: "PROVINCE" });
  const b = Object.assign(user("B"), { status: "active" });
  const c = Object.assign(user("C"), { status: "active" });
  const db = dbWith({
    systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }, enabledWithdrawRules(10000)],
    users: [a, b, c], referralCandidates: [
      { _id: "RC_B", userId: "B", referrerUserId: "A", expiresAt: new Date("2099-12-31T00:00:00.000Z") },
      { _id: "RC_C", userId: "C", referrerUserId: "B", expiresAt: new Date("2099-12-31T00:00:00.000Z") }
    ], referralRelations: [],
    regionAgents: [region("CITY", "河北省", "唐山市", "CITY_A"), region("PROVINCE", "河北省", "", "PROVINCE_A")]
  });
  assert.strictEqual((await bindReferralIfEligible({ db, userId: "B", orderId: "PAID_B0", orderNo: "TEST_FLOW_PAID_B0" })).bound, true);
  assert.strictEqual((await bindReferralIfEligible({ db, userId: "C", orderId: "PAID_C0", orderNo: "TEST_FLOW_PAID_C0" })).bound, true);
  assert.strictEqual(db.rows("users").find((item) => item._id === "B").referrerUserId, "A");
  assert.strictEqual(db.rows("referralRelations").length, 2);
  const refreshedB = db.rows("users").find((item) => item._id === "B");
  for (let index = 1; index <= 3; index += 1) await recordRewardsIfEligible({ db, order: order(`flow-${index}`, refreshedB, 999900) });
  const direct = ledgers(db, "DIRECT_REWARD");
  assert.deepStrictEqual(direct.map((item) => item.amountFen), [199980, 299970, 499950]);
  assert.strictEqual(ledgers(db, "CITY_REWARD").length, 3);
  assert.strictEqual(ledgers(db, "PROVINCE_REWARD").length, 3);
  const admin = loadAdminRewardApi(db, { uid: "reward_admin" });
  for (const ledger of direct) assert.strictEqual((await admin.main({ action: "settleRewardLedger", ledgerId: ledger._id })).success, true);
  assert.strictEqual(db.rows("wallets").find((item) => item.userId === "A").availableBalanceFen, 999900);
  const wallet = loadWalletApi(db, a);
  const request = await wallet.main({ action: "applyWithdraw", amountFen: 100000, accountInfo: withdrawAccount(), clientRequestId: "flow-withdraw-001" });
  assert.strictEqual(request.success, true);
  const withdrawId = request.data.request._id;
  await admin.main({ action: "startWithdrawReview", withdrawId });
  await admin.main({ action: "approveWithdraw", withdrawId });
  await admin.main(Object.assign({ action: "markWithdrawPaid", withdrawId }, externalPayment()));
  assert.strictEqual(db.rows("withdrawRequests")[0].status, "PAID");
  assert.strictEqual(db.rows("wallets").find((item) => item.userId === "A").frozenBalanceFen, 0);
});

test("普通用户钱包接口忽略伪造userId且服务端拒绝超余额提现金额", async () => {
  const currentUser = { _id: "U1", openid: "wallet_owner" };
  const db = dbWith({
    systemSettings: [enabledWithdrawRules(10000)],
    users: [currentUser, { _id: "U2", openid: "other_wallet" }],
    wallets: [{ _id: "W1", userId: "U1", availableBalanceFen: 20000, frozenBalanceFen: 0 }, { _id: "W2", userId: "U2", availableBalanceFen: 90000, frozenBalanceFen: 0 }]
  });
  const api = loadWalletApi(db, currentUser);
  const own = await api.main({ action: "getMyWallet", userId: "U2" });
  assert.strictEqual(own.success, true);
  assert.strictEqual(own.data.wallet._id, "W1");
  const tampered = await api.main({ action: "applyWithdraw", userId: "U2", amountFen: 20001, accountInfo: withdrawAccount(), clientRequestId: "tamper-wallet-001" });
  assert.strictEqual(tampered.code, "INSUFFICIENT_WALLET_BALANCE");
  assert.deepStrictEqual(db.rows("wallets").find((item) => item._id === "W1").availableBalanceFen, 20000);
});

test("结算申请服务端校验银行卡、收款人、银行和手机号", async () => {
  const currentUser = { _id: "U1", openid: "wallet_validate" };
  const db = dbWith({ users: [currentUser], wallets: [{ _id: "W1", userId: "U1", availableBalanceFen: 50000, frozenBalanceFen: 0 }], systemSettings: [enabledWithdrawRules(10000)] });
  const api = loadWalletApi(db, currentUser);
  const invalidCard = await api.main({ action: "applyWithdraw", amountFen: 10000, accountInfo: Object.assign({}, withdrawAccount(), { bankCardNo: "123ABC" }), clientRequestId: "validate-card-001" });
  const invalidPhone = await api.main({ action: "applyWithdraw", amountFen: 10000, accountInfo: Object.assign({}, withdrawAccount(), { phone: "123" }), clientRequestId: "validate-phone-001" });
  assert.strictEqual(invalidCard.code, "INVALID_BANK_CARD");
  assert.strictEqual(invalidPhone.code, "INVALID_PHONE");
  assert.strictEqual(db.rows("withdrawRequests").length, 0);
});

test("INACTIVE用户不能提交新的结算申请", async () => {
  const currentUser = { _id: "U1", openid: "wallet_inactive", participantStatus: "INACTIVE" };
  const db = dbWith({ users: [currentUser], wallets: [{ _id: "W1", userId: "U1", availableBalanceFen: 50000, frozenBalanceFen: 0 }], systemSettings: [enabledWithdrawRules(10000)] });
  const result = await loadWalletApi(db, currentUser).main({ action: "applyWithdraw", amountFen: 10000, accountInfo: withdrawAccount(), clientRequestId: "inactive-settle-001" });
  assert.strictEqual(result.code, "PARTICIPANT_INACTIVE");
  assert.strictEqual(db.rows("wallets")[0].availableBalanceFen, 50000);
});

test("普通用户结算列表只返回脱敏银行卡且不能读取他人申请", async () => {
  const currentUser = { _id: "U1", openid: "wallet_mask" };
  const db = dbWith({
    users: [currentUser, { _id: "U2", openid: "wallet_other" }],
    wallets: [{ _id: "W1", userId: "U1", availableBalanceFen: 0, frozenBalanceFen: 10000 }], systemSettings: [enabledWithdrawRules(10000)],
    withdrawRequests: [
      { _id: "OWN", userId: "U1", amountFen: 10000, status: "PENDING", accountInfoSnapshot: withdrawAccount(), createdAt: new Date() },
      { _id: "OTHER", userId: "U2", amountFen: 10000, status: "PENDING", accountInfoSnapshot: Object.assign({}, withdrawAccount(), { bankCardNo: "6222029999990000" }), createdAt: new Date() }
    ]
  });
  const result = await loadWalletApi(db, currentUser).main({ action: "getMyWallet", userId: "U2" });
  assert.strictEqual(result.data.withdrawals.length, 1);
  assert.strictEqual(result.data.withdrawals[0].bankCardMasked, "**** **** **** 7890");
  assert.ok(!JSON.stringify(result.data).includes("6222021234567890"));
  assert.ok(!JSON.stringify(result.data).includes("6222029999990000"));
});

test("历史结算申请缺少银行字段时用户列表安全降级", async () => {
  const currentUser = { _id: "U1", openid: "wallet_legacy" };
  const db = dbWith({ users: [currentUser], wallets: [{ _id: "W1", userId: "U1", availableBalanceFen: 0, frozenBalanceFen: 0 }], systemSettings: [enabledWithdrawRules(10000)], withdrawRequests: [{ _id: "OLD", userId: "U1", amountFen: 10000, status: "PAID", accountInfoSnapshot: {}, createdAt: new Date() }] });
  const result = await loadWalletApi(db, currentUser).main({ action: "getMyWallet" });
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.withdrawals[0].bankCardMasked, "历史记录未登记");
});

test("确认已打款必须包含外部打款时间和方式", async () => {
  const db = dbWith({ systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }], users: [{ _id: "U1" }], wallets: [{ _id: "W1", userId: "U1", availableBalanceFen: 0, frozenBalanceFen: 10000 }], withdrawRequests: [{ _id: "WD1", userId: "U1", amountFen: 10000, status: "APPROVED", walletRecordIds: [], accountInfoSnapshot: withdrawAccount() }] });
  const result = await loadAdminRewardApi(db, { uid: "reward_admin" }).main({ action: "markWithdrawPaid", withdrawId: "WD1" });
  assert.strictEqual(result.code, "INVALID_PAYMENT_METHOD");
  assert.strictEqual(db.rows("withdrawRequests")[0].status, "APPROVED");
  assert.strictEqual(db.rows("wallets")[0].frozenBalanceFen, 10000);
});

test("结算审计仅记录银行卡后四位而不记录完整卡号", async () => {
  const db = dbWith({ systemSettings: [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }], users: [{ _id: "U1" }], wallets: [{ _id: "W1", userId: "U1", availableBalanceFen: 0, frozenBalanceFen: 10000 }], withdrawRequests: [{ _id: "WD1", userId: "U1", amountFen: 10000, status: "APPROVED", walletRecordIds: [], accountInfoSnapshot: withdrawAccount() }] });
  const result = await loadAdminRewardApi(db, { uid: "reward_admin" }).main(Object.assign({ action: "markWithdrawPaid", withdrawId: "WD1" }, externalPayment()));
  assert.strictEqual(result.success, true);
  const audit = JSON.stringify(db.rows("adminAuditLogs")[0]);
  assert.ok(audit.includes("7890"));
  assert.ok(!audit.includes("6222021234567890"));
});

function profile(userId, identityLevel) { return { _id: `PROFILE_${userId}`, userId, identityLevel, settlementLevel: identityLevel }; }
function v21Order(id, buyer, priceFen) {
  const value = order(id, buyer, priceFen);
  value.rewardRuleVersion = "V21_TEAM_UMBRELLA";
  value.receivedAt = new Date("2026-08-26T00:00:00.000Z");
  return value;
}
function v21Db(users, profiles, records, extra) {
  return dbWith(Object.assign({ users, agentProfiles: profiles, performanceRecords: records, orders: [] }, extra || {}));
}

function recoveryFixture(id) {
  const province = user(`${id}_PROVINCE`);
  const city = user(`${id}_CITY`, province._id);
  const district = user(`${id}_DISTRICT`, city._id);
  const member = user(`${id}_MEMBER`, district._id);
  const buyer = user(`${id}_BUYER`, member._id);
  const value = v21Order(id, buyer, 999900);
  value.goodsAmountFen = 999900;
  value.rewardProcessing = { status: "PENDING", rewardRuleVersion: "V21_TEAM_UMBRELLA", attempts: 0 };
  const record = { _id: `PERFORMANCE_${id}`, orderId: value._id, buyerUserId: buyer._id, directReferrerUserId: member._id, ancestorUserIds: [member._id, district._id, city._id, province._id], performanceFen: 999900 };
  const db = v21Db([province, city, district, member, buyer], [profile(city._id, "CITY"), profile(province._id, "PROVINCE")], [record], { orders: [value], systemSettings: [] });
  return { db, order: value, record, province, city, district, member, buyer };
}

test("奖励恢复1：收货事务先写PENDING并确保业绩", () => {
  const code = fs.readFileSync(path.join(ROOT, "cloudfunctions", "orderApi", "index.js"), "utf8");
  assert.match(code, /status: "PENDING"[\s\S]*recordPerformanceIfNeeded\(\{ db, order: receivedOrder, transaction/);
});

test("奖励恢复2：正常处理最终COMPLETED", async () => {
  const fixture = recoveryFixture("RECOVERY_COMPLETE");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "COMPLETED");
});

test("奖励恢复3：中途异常保留FAILED可补偿状态", async () => {
  const fixture = recoveryFixture("RECOVERY_FAILED");
  fixture.db.failOnAdd = "rewardLedgers";
  await assert.rejects(processOrderRewards({ db: fixture.db, orderId: fixture.order._id }));
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "FAILED");
});

test("奖励恢复4：已有业绩重试不重复", async () => {
  const fixture = recoveryFixture("RECOVERY_PERFORMANCE");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("performanceRecords").length, 1);
});

test("奖励恢复5：已有直属流水重试不重复", async () => {
  const fixture = recoveryFixture("RECOVERY_DIRECT_EXISTING");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(ledgers(fixture.db, "DIRECT_REWARD").length, 1);
});

test("奖励恢复6：已有市代流水重试不重复", async () => {
  const fixture = recoveryFixture("RECOVERY_CITY_EXISTING");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(ledgers(fixture.db, "CITY_UMBRELLA_REWARD").length, 1);
});

test("奖励恢复7：已有省代流水重试不重复", async () => {
  const fixture = recoveryFixture("RECOVERY_PROVINCE_EXISTING");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(ledgers(fixture.db, "PROVINCE_UMBRELLA_REWARD").length, 1);
});

test("奖励恢复8：直属序号已预留时使用原序号且不重复推进", async () => {
  const fixture = recoveryFixture("RECOVERY_SEQUENCE");
  fixture.db.state.orders[0].rewardProcessing.directOrderIndex = 1;
  fixture.db.state.directRewardSequences = [{ _id: fixture.member._id, userId: fixture.member._id, directEligibleOrderCount: 1 }];
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("directRewardSequences")[0].directEligibleOrderCount, 1);
  assert.strictEqual(ledgers(fixture.db, "DIRECT_REWARD")[0].directOrderIndex, 1);
});

test("奖励恢复9：同一订单补偿两次结果一致", async () => {
  const fixture = recoveryFixture("RECOVERY_TWICE");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  const first = ledgers(fixture.db).map((item) => item.idempotencyKey).sort();
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.deepStrictEqual(ledgers(fixture.db).map((item) => item.idempotencyKey).sort(), first);
});

test("奖励恢复10：非RECEIVED订单不能补偿", async () => {
  const fixture = recoveryFixture("RECOVERY_NOT_RECEIVED");
  fixture.db.state.orders[0].status = "SHIPPED";
  await assert.rejects(processOrderRewards({ db: fixture.db, orderId: fixture.order._id }), (error) => error.code === "ORDER_NOT_RECEIVED");
});

test("奖励恢复11：已COMPLETED订单安全幂等", async () => {
  const fixture = recoveryFixture("RECOVERY_ALREADY_DONE");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  const repeated = await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(repeated.alreadyCompleted, true);
});

test("奖励恢复12：非管理员不能调用补偿", async () => {
  const fixture = recoveryFixture("RECOVERY_FORBIDDEN");
  const result = await loadAdminRewardApi(fixture.db, { uid: "not_admin" }).main({ action: "retryIncompleteOrderRewards", orderId: fixture.order._id });
  assert.strictEqual(result.success, false);
  assert.strictEqual(result.code, "ADMIN_FORBIDDEN");
});

test("奖励恢复13：管理员补偿写审计日志", async () => {
  const fixture = recoveryFixture("RECOVERY_AUDIT");
  fixture.db.state.systemSettings = [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }];
  const result = await loadAdminRewardApi(fixture.db, { uid: "reward_admin" }).main({ action: "retryIncompleteOrderRewards", orderId: fixture.order._id });
  assert.strictEqual(result.success, true);
  assert.strictEqual(fixture.db.rows("adminAuditLogs")[0].action, "RETRY_INCOMPLETE_ORDER_REWARDS");
});

test("奖励恢复14：MEMBER第一单直属20%为199980分", async () => {
  const fixture = recoveryFixture("RECOVERY_DIRECT_AMOUNT");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.deepStrictEqual(ledgers(fixture.db, "DIRECT_REWARD").map((item) => [item.userId, item.amountFen]), [[fixture.member._id, 199980]]);
});

test("奖励恢复15：CITY固定奖为2000分", async () => {
  const fixture = recoveryFixture("RECOVERY_CITY_AMOUNT");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.deepStrictEqual(ledgers(fixture.db, "CITY_UMBRELLA_REWARD").map((item) => [item.userId, item.amountFen]), [[fixture.city._id, 2000]]);
});

test("奖励恢复16：PROVINCE固定奖为5000分", async () => {
  const fixture = recoveryFixture("RECOVERY_PROVINCE_AMOUNT");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.deepStrictEqual(ledgers(fixture.db, "PROVINCE_UMBRELLA_REWARD").map((item) => [item.userId, item.amountFen]), [[fixture.province._id, 5000]]);
});

test("奖励恢复17：DISTRICT不产生固定伞下奖", async () => {
  const fixture = recoveryFixture("RECOVERY_DISTRICT_NONE");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(ledgers(fixture.db).some((item) => item.userId === fixture.district._id), false);
});

test("奖励恢复18：补偿不修改订单金额", async () => {
  const fixture = recoveryFixture("RECOVERY_AMOUNT_IMMUTABLE");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("orders")[0].payAmountFen, 999900);
});

test("奖励恢复19：补偿不修改推荐关系", async () => {
  const fixture = recoveryFixture("RECOVERY_REFERRAL_IMMUTABLE");
  const before = fixture.db.rows("users").map((item) => [item._id, item.referrerUserId]);
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.deepStrictEqual(fixture.db.rows("users").map((item) => [item._id, item.referrerUserId]), before);
});

test("奖励恢复20：模拟timeout停在PROCESSING后可恢复", async () => {
  const fixture = recoveryFixture("RECOVERY_TIMEOUT");
  await beginProcessing(fixture.db, fixture.order._id);
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "PROCESSING");
  fixture.db.state.orders[0].rewardProcessing.processingLeaseExpiresAt = new Date(Date.now() - 1);
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "COMPLETED");
  assert.strictEqual(ledgers(fixture.db).length, 3);
});

test("V2.1：省A→市B→用户C的9999订单独立生成市代20和省代50", async () => {
  const a = user("V21_A"); const b = user("V21_B", "V21_A"); const c = user("V21_C", "V21_B");
  const value = v21Order("v21-city-province", c, 999900);
  const db = v21Db([a, b, c], [profile("V21_A", "PROVINCE"), profile("V21_B", "CITY")], [{ orderId: value._id, buyerUserId: c._id, ancestorUserIds: [b._id, a._id] }], { orders: [value], regionAgents: [region("CITY", "河北省", "唐山市", "OLD_CITY")] });
  await recordRewardsIfEligible({ db, order: value });
  const rows = ledgers(db);
  assert.deepStrictEqual(rows.map((item) => [item.rewardType, item.userId, item.amountFen]).sort(), [["CITY_UMBRELLA_REWARD", b._id, 2000], ["DIRECT_REWARD", b._id, 199980], ["PROVINCE_UMBRELLA_REWARD", a._id, 5000]].sort());
  assert.strictEqual(rows.some((item) => item.rewardType === "CITY_REWARD" || item.rewardType === "PROVINCE_REWARD"), false);
});

test("V2.1：同等级最近一级截断省代和市代", async () => {
  const a = user("CUT_A"); const b = user("CUT_B", "CUT_A"); const c = user("CUT_C", "CUT_B"); const d = user("CUT_D", "CUT_C");
  const value = v21Order("v21-cutoff", d, 999900);
  const db = v21Db([a, b, c, d], [profile("CUT_A", "PROVINCE"), profile("CUT_B", "PROVINCE"), profile("CUT_C", "CITY")], [{ orderId: value._id, buyerUserId: d._id, ancestorUserIds: [c._id, b._id, a._id] }], { orders: [value] });
  await recordRewardsIfEligible({ db, order: value });
  assert.deepStrictEqual(ledgers(db).filter((item) => item.rewardType.includes("UMBRELLA")).map((item) => [item.rewardType, item.userId]).sort(), [["CITY_UMBRELLA_REWARD", c._id], ["PROVINCE_UMBRELLA_REWARD", b._id]].sort());
});

test("V2.1：市代最近一级截断且19999使用30元", async () => {
  const a = user("CITY_A"); const b = user("CITY_B", "CITY_A"); const c = user("CITY_C", "CITY_B");
  const value = v21Order("v21-city-cutoff", c, 1999900);
  const db = v21Db([a, b, c], [profile("CITY_A", "CITY"), profile("CITY_B", "CITY")], [{ orderId: value._id, buyerUserId: c._id, ancestorUserIds: [b._id, a._id] }], { orders: [value] });
  await recordRewardsIfEligible({ db, order: value });
  const cityRows = ledgers(db, "CITY_UMBRELLA_REWARD");
  assert.deepStrictEqual(cityRows.map((item) => [item.userId, item.amountFen]), [[b._id, 3000]]);
});

test("V2.1：省代不会被包含式判断为市代", async () => {
  const a = user("STRICT_A"); const b = user("STRICT_B", "STRICT_A"); const value = v21Order("v21-strict", b, 999900);
  const db = v21Db([a, b], [profile("STRICT_A", "PROVINCE")], [{ orderId: value._id, buyerUserId: b._id, ancestorUserIds: [a._id] }], { orders: [value] });
  await recordRewardsIfEligible({ db, order: value });
  assert.strictEqual(ledgers(db, "CITY_UMBRELLA_REWARD").length, 0);
  assert.strictEqual(ledgers(db, "PROVINCE_UMBRELLA_REWARD")[0].amountFen, 5000);
});

test("V2.1：仅存在单级代理时只生成对应伞下奖", async () => {
  const city = user("ONLY_CITY"); const buyer = user("ONLY_CITY_BUYER", "ONLY_CITY"); const cityOrder = v21Order("v21-only-city", buyer, 999900);
  const cityDb = v21Db([city, buyer], [profile(city._id, "CITY")], [{ orderId: cityOrder._id, buyerUserId: buyer._id, ancestorUserIds: [city._id] }], { orders: [cityOrder] });
  await recordRewardsIfEligible({ db: cityDb, order: cityOrder });
  assert.strictEqual(ledgers(cityDb, "CITY_UMBRELLA_REWARD").length, 1); assert.strictEqual(ledgers(cityDb, "PROVINCE_UMBRELLA_REWARD").length, 0);
  const province = user("ONLY_PROVINCE"); const provinceBuyer = user("ONLY_PROVINCE_BUYER", "ONLY_PROVINCE"); const provinceOrder = v21Order("v21-only-province", provinceBuyer, 999900);
  const provinceDb = v21Db([province, provinceBuyer], [profile(province._id, "PROVINCE")], [{ orderId: provinceOrder._id, buyerUserId: provinceBuyer._id, ancestorUserIds: [province._id] }], { orders: [provinceOrder] });
  await recordRewardsIfEligible({ db: provinceDb, order: provinceOrder });
  assert.strictEqual(ledgers(provinceDb, "CITY_UMBRELLA_REWARD").length, 0); assert.strictEqual(ledgers(provinceDb, "PROVINCE_UMBRELLA_REWARD").length, 1);
});

test("V2.1：重复处理保持幂等，缺失业绩快照不回退当前推荐树", async () => {
  const city = user("NO_RECORD_CITY"); const buyer = user("NO_RECORD_BUYER", "NO_RECORD_CITY"); const value = v21Order("v21-missing-performance", buyer, 999900);
  const db = v21Db([city, buyer], [profile(city._id, "CITY")], [], { orders: [value], regionAgents: [region("CITY", "河北省", "唐山市", city._id)] });
  const first = await recordRewardsIfEligible({ db, order: value });
  const second = await recordRewardsIfEligible({ db, order: value });
  assert.strictEqual(first.umbrellaPending, true); assert.strictEqual(second.umbrellaPending, true);
  assert.strictEqual(ledgers(db, "CITY_UMBRELLA_REWARD").length, 0); assert.strictEqual(ledgers(db, "CITY_REWARD").length, 0);
  assert.strictEqual(db.rows("orders")[0].umbrellaRewardProcessing.reason, "PERFORMANCE_RECORD_NOT_FOUND");
});

test("V2.1：历史版本补算仍走地理区域奖而不会生成伞下奖", async () => {
  const buyer = user("HISTORY_BUYER"); const value = order("v1-history", buyer, 999900); value.rewardRuleVersion = "V1_GEO_REGION";
  const db = dbWith({ users: [buyer], regionAgents: [region("CITY", "河北省", "唐山市", "HISTORY_CITY"), region("PROVINCE", "河北省", "", "HISTORY_PROVINCE")], orders: [value] });
  await recordRewardsIfEligible({ db, order: value });
  assert.strictEqual(ledgers(db, "CITY_REWARD").length, 1); assert.strictEqual(ledgers(db, "PROVINCE_REWARD").length, 1);
  assert.strictEqual(ledgers(db, "CITY_UMBRELLA_REWARD").length, 0);
});

test("V2.1：首次 RECEIVED 按生效时间冻结规则版本，并且不查询地理区域奖", async () => {
  const buyer = user("FREEZE_BUYER"); const value = order("v21-freeze", buyer, 999900); value.status = "SHIPPED";
  const db = dbWith({
    orders: [value], users: [buyer], performanceRecords: [], agentProfiles: [], agentLevelRecords: [], quarterlyPerformance: [],
    systemSettings: [{ key: "rewardRules", value: { v21EffectiveAt: "2026-08-01T00:00:00+08:00" } }],
    regionAgents: [region("CITY", "河北省", "唐山市", "LEGACY_CITY")]
  });
  const api = loadOrderApi(db, buyer);
  const result = await api.main({ action: "confirmReceipt", orderId: value._id });
  assert.strictEqual(result.success, true);
  assert.strictEqual(db.rows("orders")[0].rewardRuleVersion, "V21_TEAM_UMBRELLA");
  assert.strictEqual(ledgers(db, "CITY_REWARD").length, 0);
  assert.strictEqual(db.rows("performanceRecords").length, 1);
});

test("V2.1：INACTIVE 直属推荐人不获得新的直属循环奖励", async () => {
  const c = Object.assign(user("INACTIVE_DIRECT"), { participantStatus: "INACTIVE" }); const g = user("INACTIVE_DIRECT_BUYER", c._id);
  const value = v21Order("inactive-direct", g, 999900);
  const db = v21Db([c, g], [], [{ orderId: value._id, buyerUserId: g._id, ancestorUserIds: [c._id] }], { orders: [value] });
  await recordRewardsIfEligible({ db, order: value });
  assert.strictEqual(ledgers(db, "DIRECT_REWARD").length, 0);
});

test("V2.1：跳过 INACTIVE 市代，奖励最近有效市代", async () => {
  const a = user("ACTIVE_CITY"); const c = Object.assign(user("INACTIVE_CITY", a._id), { participantStatus: "INACTIVE" }); const d = user("CITY_BUYER", c._id);
  const value = v21Order("inactive-city", d, 999900);
  const db = v21Db([a, c, d], [profile(a._id, "CITY"), profile(c._id, "CITY")], [{ orderId: value._id, buyerUserId: d._id, ancestorUserIds: [c._id, a._id] }], { orders: [value] });
  await recordRewardsIfEligible({ db, order: value });
  assert.deepStrictEqual(ledgers(db, "CITY_UMBRELLA_REWARD").map((item) => [item.userId, item.amountFen]), [[a._id, 2000]]);
});

test("V2.1：跳过 INACTIVE 省代，奖励最近有效省代", async () => {
  const a = user("ACTIVE_PROVINCE"); const c = Object.assign(user("INACTIVE_PROVINCE", a._id), { participantStatus: "INACTIVE" }); const d = user("PROVINCE_BUYER", c._id);
  const value = v21Order("inactive-province", d, 999900);
  const db = v21Db([a, c, d], [profile(a._id, "PROVINCE"), profile(c._id, "PROVINCE")], [{ orderId: value._id, buyerUserId: d._id, ancestorUserIds: [c._id, a._id] }], { orders: [value] });
  await recordRewardsIfEligible({ db, order: value });
  assert.deepStrictEqual(ledgers(db, "PROVINCE_UMBRELLA_REWARD").map((item) => [item.userId, item.amountFen]), [[a._id, 5000]]);
});

function transactionBusyError() {
  const error = new Error("[ResourceUnavailable.TransactionBusy] Transaction is busy");
  error.code = -501001;
  return error;
}

test("transaction retry: first TransactionBusy then success", async () => {
  let calls = 0;
  const db = { async runTransaction() { calls += 1; if (calls === 1) throw transactionBusyError(); return { result: "ok" }; } };
  const result = await runTransactionWithRetry(db, () => {}, { sleep: async () => {}, random: () => 0, logger: null });
  assert.strictEqual(result.result, "ok");
  assert.strictEqual(calls, 2);
});

test("transaction retry: two TransactionBusy failures then success", async () => {
  let calls = 0;
  const db = { async runTransaction() { calls += 1; if (calls <= 2) throw transactionBusyError(); return { result: "ok" }; } };
  await runTransactionWithRetry(db, () => {}, { sleep: async () => {}, random: () => 0, logger: null });
  assert.strictEqual(calls, 3);
});

test("transaction retry: max attempts returns TRANSACTION_BUSY", async () => {
  let calls = 0;
  const db = { async runTransaction() { calls += 1; throw transactionBusyError(); } };
  await assert.rejects(runTransactionWithRetry(db, () => {}, { maxAttempts: 3, sleep: async () => {}, random: () => 0, logger: null }), (error) => error.code === "TRANSACTION_BUSY");
  assert.strictEqual(calls, 3);
});

test("transaction retry: business errors are not retried", async () => {
  let calls = 0;
  const db = { async runTransaction() { calls += 1; const error = new Error("ORDER_NOT_RECEIVED"); error.code = "ORDER_NOT_RECEIVED"; throw error; } };
  await assert.rejects(runTransactionWithRetry(db, () => {}, { sleep: async () => {}, logger: null }), (error) => error.code === "ORDER_NOT_RECEIVED");
  assert.strictEqual(calls, 1);
});

test("transaction retry: direct ledger remains unique after reward transaction retry", async () => {
  const fixture = recoveryFixture("BUSY_DIRECT"); fixture.db.busyOnTransactionCalls.add(3);
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(ledgers(fixture.db, "DIRECT_REWARD").length, 1);
});

test("transaction retry: city ledger remains unique after reward transaction retry", async () => {
  const fixture = recoveryFixture("BUSY_CITY"); fixture.db.busyOnTransactionCalls.add(3);
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(ledgers(fixture.db, "CITY_UMBRELLA_REWARD").length, 1);
});

test("transaction retry: province ledger remains unique after reward transaction retry", async () => {
  const fixture = recoveryFixture("BUSY_PROVINCE"); fixture.db.busyOnTransactionCalls.add(3);
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(ledgers(fixture.db, "PROVINCE_UMBRELLA_REWARD").length, 1);
});

test("transaction retry: direct sequence advances once", async () => {
  const fixture = recoveryFixture("BUSY_SEQUENCE"); fixture.db.busyOnTransactionCalls.add(3);
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("directRewardSequences")[0].directEligibleOrderCount, 1);
});

test("processing lease: interrupted PROCESSING can be recovered after expiry", async () => {
  const fixture = recoveryFixture("LEASE_RECOVERY");
  const started = await beginProcessing(fixture.db, fixture.order._id, { processingToken: "owner-a", nowMs: Date.now() - PROCESSING_LEASE_MS - 1 });
  assert.strictEqual(started.inProgress, false);
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id, processingToken: "owner-b" });
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "COMPLETED");
});

test("processing lease: concurrent compensation awards only once", async () => {
  const fixture = recoveryFixture("LEASE_CONCURRENT");
  const results = await Promise.all([
    processOrderRewards({ db: fixture.db, orderId: fixture.order._id, processingToken: "owner-a" }),
    processOrderRewards({ db: fixture.db, orderId: fixture.order._id, processingToken: "owner-b" })
  ]);
  assert.strictEqual(results.filter((item) => item.inProgress).length, 1);
  assert.strictEqual(ledgers(fixture.db).length, 3);
  assert.strictEqual(fixture.db.rows("directRewardSequences")[0].directEligibleOrderCount, 1);
  assert.strictEqual(fixture.db.rows("performanceRecords").length, 1);
});

test("processing lease: FAILED order can be compensated again", async () => {
  const fixture = recoveryFixture("FAILED_RETRY");
  fixture.db.state.orders[0].rewardProcessing.status = "FAILED";
  fixture.db.state.orders[0].rewardProcessing.lastErrorCode = "TRANSACTION_BUSY";
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "COMPLETED");
});

test("processing lease: COMPLETED compensation remains idempotent", async () => {
  const fixture = recoveryFixture("COMPLETED_RETRY");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  const repeated = await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(repeated.alreadyCompleted, true);
  assert.strictEqual(ledgers(fixture.db).length, 3);
});

test("transaction retry: exhausted reward transaction records TRANSACTION_BUSY", async () => {
  const fixture = recoveryFixture("BUSY_EXHAUSTED");
  [3, 4, 5, 6].forEach((call) => fixture.db.busyOnTransactionCalls.add(call));
  await assert.rejects(processOrderRewards({ db: fixture.db, orderId: fixture.order._id }), (error) => error.code === "TRANSACTION_BUSY");
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "FAILED");
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.lastErrorCode, "TRANSACTION_BUSY");
});

test("compensation audit: repeated and in-progress calls do not duplicate success audit", async () => {
  const fixture = recoveryFixture("AUDIT_ONCE");
  fixture.db.state.systemSettings = [{ key: "adminUids", value: ["reward_admin"] }, { key: "adminOpenids", value: [] }];
  const api = loadAdminRewardApi(fixture.db, { uid: "reward_admin" });
  await api.main({ action: "retryIncompleteOrderRewards", orderId: fixture.order._id });
  await api.main({ action: "retryIncompleteOrderRewards", orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("adminAuditLogs").filter((item) => item.action === "RETRY_INCOMPLETE_ORDER_REWARDS").length, 1);
});

test("transaction retry: V2.1 reward amounts remain 20 percent, 20 yuan and 50 yuan", async () => {
  const fixture = recoveryFixture("BUSY_AMOUNTS"); fixture.db.busyOnTransactionCalls.add(3);
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.deepStrictEqual(ledgers(fixture.db).map((item) => [item.rewardType, item.amountFen]).sort(), [
    ["CITY_UMBRELLA_REWARD", 2000], ["DIRECT_REWARD", 199980], ["PROVINCE_UMBRELLA_REWARD", 5000]
  ].sort());
});

function transactionConflictError(code) {
  const error = new Error(code || "[ResourceUnavailable.TransactionConflict] Transaction is conflict, maybe resource operated by others");
  error.code = -501001;
  return error;
}

test("conflict resilience 1: TransactionBusy first failure then success", async () => {
  let calls = 0;
  const db = { async runTransaction() { calls += 1; if (calls === 1) throw transactionBusyError(); return { result: "ok" }; } };
  await runTransactionWithRetry(db, () => {}, { sleep: async () => {}, random: () => 0, logger: null });
  assert.strictEqual(calls, 2);
});

test("conflict resilience 2: TransactionConflict first failure then success", async () => {
  let calls = 0;
  const db = { async runTransaction() { calls += 1; if (calls === 1) throw transactionConflictError(); return { result: "ok" }; } };
  await runTransactionWithRetry(db, () => {}, { sleep: async () => {}, random: () => 0, logger: null });
  assert.strictEqual(calls, 2);
});

test("conflict resilience 3: Busy then Conflict then success", async () => {
  let calls = 0;
  const db = { async runTransaction() { calls += 1; if (calls === 1) throw transactionBusyError(); if (calls === 2) throw transactionConflictError(); return { result: "ok" }; } };
  await runTransactionWithRetry(db, () => {}, { sleep: async () => {}, random: () => 0, logger: null });
  assert.strictEqual(calls, 3);
});

test("conflict resilience 4: exhausted TransactionConflict is explicit", async () => {
  let calls = 0;
  const db = { async runTransaction() { calls += 1; throw transactionConflictError(); } };
  await assert.rejects(runTransactionWithRetry(db, () => {}, { maxAttempts: 4, sleep: async () => {}, random: () => 0, logger: null }), (error) => error.code === "TRANSACTION_CONFLICT");
  assert.strictEqual(calls, 4);
});

test("conflict resilience 5: non-transaction errors are never retried", async () => {
  let calls = 0;
  const error = new Error("permission denied"); error.code = -501001;
  const db = { async runTransaction() { calls += 1; throw error; } };
  await assert.rejects(runTransactionWithRetry(db, () => {}, { sleep: async () => {}, logger: null }), /permission denied/);
  assert.strictEqual(calls, 1);
  assert.strictEqual(normalizeTransactionErrorCode(error), "");
});

test("conflict resilience 6: failure-state TransactionConflict retries successfully", async () => {
  const fixture = recoveryFixture("FAIL_STATE_CONFLICT");
  [3, 4, 5, 6, 7].forEach((call) => fixture.db.conflictOnTransactionCalls.add(call));
  await assert.rejects(processOrderRewards({ db: fixture.db, orderId: fixture.order._id }), (error) => error.code === "TRANSACTION_CONFLICT");
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "FAILED");
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.lastErrorCode, "TRANSACTION_CONFLICT");
});

test("conflict resilience 7: stale processing token cannot write FAILED", async () => {
  const fixture = recoveryFixture("STALE_FAILURE_TOKEN");
  await beginProcessing(fixture.db, fixture.order._id, { processingToken: "owner-a" });
  fixture.db.state.orders[0].rewardProcessing.processingToken = "owner-b";
  await failProcessing(fixture.db, fixture.order._id, "owner-a", transactionConflictError());
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "PROCESSING");
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.processingToken, "owner-b");
});

test("conflict resilience 8: COMPLETED cannot be overwritten by FAILED", async () => {
  const fixture = recoveryFixture("COMPLETED_FAILURE_GUARD");
  fixture.db.state.orders[0].rewardProcessing.status = "COMPLETED";
  fixture.db.state.orders[0].rewardProcessing.processingToken = "";
  await failProcessing(fixture.db, fixture.order._id, "old-owner", transactionConflictError());
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "COMPLETED");
});

test("conflict resilience 9: receipt remains successful when rewards are incomplete", async () => {
  const fixture = shippedPartnerFixture("PARTIAL_RECEIPT", false);
  [3, 4, 5, 6].forEach((call) => fixture.db.conflictOnTransactionCalls.add(call));
  const result = await loadOrderApi(fixture.db, fixture.buyer).main({ action: "confirmReceipt", orderId: fixture.order._id });
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.receiptCompleted, true);
  assert.strictEqual(result.data.order.status, "RECEIVED");
});

test("conflict resilience 10: receipt reports incomplete reward processing", async () => {
  const fixture = shippedPartnerFixture("PARTIAL_RECEIPT_FLAG", false);
  [3, 4, 5, 6].forEach((call) => fixture.db.conflictOnTransactionCalls.add(call));
  const result = await loadOrderApi(fixture.db, fixture.buyer).main({ action: "confirmReceipt", orderId: fixture.order._id });
  assert.strictEqual(result.data.rewardProcessingIncomplete, true);
  assert.strictEqual(result.data.rewardProcessingStatus, "FAILED");
});

test("conflict resilience 11: compensation keeps one performance record", async () => {
  const fixture = shippedPartnerFixture("CONFLICT_PERFORMANCE_ONCE", false);
  [3, 4, 5, 6].forEach((call) => fixture.db.conflictOnTransactionCalls.add(call));
  await loadOrderApi(fixture.db, fixture.buyer).main({ action: "confirmReceipt", orderId: fixture.order._id });
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("performanceRecords").length, 1);
});

test("conflict resilience 12: compensation creates only three expected rewards", async () => {
  const fixture = shippedPartnerFixture("CONFLICT_REWARDS_ONCE", false);
  [3, 4, 5, 6].forEach((call) => fixture.db.conflictOnTransactionCalls.add(call));
  await loadOrderApi(fixture.db, fixture.buyer).main({ action: "confirmReceipt", orderId: fixture.order._id });
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.deepStrictEqual(ledgers(fixture.db).map((item) => item.rewardType).sort(), ["CITY_UMBRELLA_REWARD", "DIRECT_REWARD", "PROVINCE_UMBRELLA_REWARD"].sort());
});

test("conflict resilience 13: compensation advances direct index only once", async () => {
  const fixture = recoveryFixture("CONFLICT_SEQUENCE_ONCE");
  fixture.db.state.directRewardSequences = [{ _id: fixture.member._id, userId: fixture.member._id, directEligibleOrderCount: 4 }];
  fixture.db.state.orders[0].rewardProcessing.directOrderIndex = 0;
  fixture.db.conflictOnTransactionCalls.add(3);
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("directRewardSequences")[0].directEligibleOrderCount, 5);
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.directOrderIndex, 5);
});

test("conflict resilience 14: fifth direct order remains 30 percent", async () => {
  const fixture = recoveryFixture("FIFTH_DIRECT_RATE");
  fixture.db.state.directRewardSequences = [{ _id: fixture.member._id, userId: fixture.member._id, directEligibleOrderCount: 4 }];
  fixture.db.state.orders[0].rewardProcessing.directOrderIndex = 0;
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  const direct = ledgers(fixture.db, "DIRECT_REWARD")[0];
  assert.strictEqual(direct.directOrderIndex, 5);
  assert.strictEqual(direct.amountFen, 299970);
});

test("conflict resilience 15: rejected refund history does not block rewards", async () => {
  const fixture = recoveryFixture("REJECTED_REFUND_REWARD");
  fixture.db.state.orders[0].refundReview = { status: "REJECTED", remark: "history" };
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("orders")[0].refundReview.status, "REJECTED");
  assert.strictEqual(ledgers(fixture.db).length, 3);
});

test("conflict resilience 16: concurrent compensation has one actual processor", async () => {
  const fixture = recoveryFixture("CONFLICT_CONCURRENT_COMPENSATION");
  const results = await Promise.all([
    processOrderRewards({ db: fixture.db, orderId: fixture.order._id, processingToken: "conflict-owner-a" }),
    processOrderRewards({ db: fixture.db, orderId: fixture.order._id, processingToken: "conflict-owner-b" })
  ]);
  assert.strictEqual(results.filter((item) => item.inProgress).length, 1);
  assert.strictEqual(ledgers(fixture.db).length, 3);
});

test("conflict resilience 17: completed retry makes no financial changes", async () => {
  const fixture = recoveryFixture("CONFLICT_COMPLETED_IDEMPOTENT");
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  const before = { ledgers: ledgers(fixture.db), sequence: fixture.db.rows("directRewardSequences"), performance: fixture.db.rows("performanceRecords") };
  const repeated = await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(repeated.alreadyCompleted, true);
  assert.deepStrictEqual(ledgers(fixture.db), before.ledgers);
  assert.deepStrictEqual(fixture.db.rows("directRewardSequences"), before.sequence);
  assert.deepStrictEqual(fixture.db.rows("performanceRecords"), before.performance);
});

function shippedPartnerFixture(id, missingRewardProcessing) {
  const fixture = recoveryFixture(id);
  const stored = fixture.db.state.orders[0];
  Object.assign(stored, {
    status: "SHIPPED",
    receivedAt: null,
    rewardRuleVersion: null,
    rewardRuleVersionFrozenAt: null,
    payAmountFen: 1999900,
    goodsAmountFen: 1999900,
    packageCode: "PARTNER",
    rewardConfigSnapshot: { directCycleEligible: true, rewardBaseFen: 1999900, cityRegionRewardFen: 3000, provinceRegionRewardFen: 6000 }
  });
  if (missingRewardProcessing) delete stored.rewardProcessing;
  else stored.rewardProcessing = null;
  stored.umbrellaRewardProcessing = null;
  fixture.db.state.performanceRecords = [];
  fixture.db.state.directRewardSequences = [{ _id: fixture.member._id, userId: fixture.member._id, directEligibleOrderCount: 1 }];
  fixture.db.state.systemSettings = [{ key: "rewardRules", value: { v21EffectiveAt: "2026-08-01T00:00:00+08:00" } }];
  fixture.db.strictNullObjectUpdates = true;
  return fixture;
}

async function confirmPartnerReceipt(id, missingRewardProcessing) {
  const fixture = shippedPartnerFixture(id, missingRewardProcessing);
  const result = await loadOrderApi(fixture.db, fixture.buyer).main({ action: "confirmReceipt", orderId: fixture.order._id });
  return { fixture, result, order: fixture.db.rows("orders")[0] };
}

test("reward null path 1: null rewardProcessing accepts first receipt", async () => {
  const outcome = await confirmPartnerReceipt("NULL_RECEIPT", false);
  assert.strictEqual(outcome.result.success, true);
  assert.strictEqual(outcome.order.status, "RECEIVED");
});

test("reward null path 2: missing rewardProcessing accepts first receipt", async () => {
  const outcome = await confirmPartnerReceipt("MISSING_RECEIPT", true);
  assert.strictEqual(outcome.result.success, true);
  assert.strictEqual(outcome.order.status, "RECEIVED");
});

test("reward null path 3: first receipt writes a complete PENDING object", async () => {
  const fixture = shippedPartnerFixture("PENDING_OBJECT", false);
  [2, 3, 4, 5].forEach((call) => fixture.db.busyOnTransactionCalls.add(call));
  const result = await loadOrderApi(fixture.db, fixture.buyer).main({ action: "confirmReceipt", orderId: fixture.order._id });
  const state = fixture.db.rows("orders")[0].rewardProcessing;
  assert.strictEqual(result.success, true);
  assert.strictEqual(state.status, "PENDING");
  ["attempts", "directOrderIndex", "processingToken", "processingStartedAt", "processingLeaseExpiresAt", "startedAt", "completedAt", "lastErrorCode", "rewardRuleVersion"].forEach((key) => assert.ok(Object.prototype.hasOwnProperty.call(state, key), key));
});

test("reward null path 4: PENDING to PROCESSING uses a whole object", async () => {
  const fixture = recoveryFixture("PENDING_TO_PROCESSING"); fixture.db.strictNullObjectUpdates = true;
  await beginProcessing(fixture.db, fixture.order._id, { processingToken: "token-pending" });
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "PROCESSING");
});

test("reward null path 5: PROCESSING to COMPLETED remains valid", async () => {
  const fixture = recoveryFixture("PROCESSING_TO_COMPLETED"); fixture.db.strictNullObjectUpdates = true;
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id, processingToken: "token-complete" });
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "COMPLETED");
});

test("reward null path 6: PROCESSING to FAILED remains valid", async () => {
  const fixture = recoveryFixture("PROCESSING_TO_FAILED"); fixture.db.strictNullObjectUpdates = true; fixture.db.failOnAdd = "rewardLedgers";
  await assert.rejects(processOrderRewards({ db: fixture.db, orderId: fixture.order._id }));
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "FAILED");
});

test("reward null path 7: FAILED can be compensated again", async () => {
  const fixture = recoveryFixture("FAILED_COMPENSATION"); fixture.db.failOnAdd = "rewardLedgers";
  await assert.rejects(processOrderRewards({ db: fixture.db, orderId: fixture.order._id }));
  fixture.db.failOnAdd = "";
  await processOrderRewards({ db: fixture.db, orderId: fixture.order._id });
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.status, "COMPLETED");
});

test("reward null path 8: normalize preserves directOrderIndex", () => {
  assert.strictEqual(normalizeRewardProcessing({ status: "FAILED", directOrderIndex: 2 }, { status: "PROCESSING" }).directOrderIndex, 2);
});

test("reward null path 9: attempts increment from the existing value", async () => {
  const fixture = recoveryFixture("ATTEMPTS_INCREMENT"); fixture.db.state.orders[0].rewardProcessing.attempts = 3;
  await beginProcessing(fixture.db, fixture.order._id, { processingToken: "attempt-token" });
  assert.strictEqual(fixture.db.rows("orders")[0].rewardProcessing.attempts, 4);
});

test("reward null path 10: normalize preserves token and lease unless explicitly changed", () => {
  const lease = new Date("2026-09-01T10:00:00.000Z");
  const state = normalizeRewardProcessing({ processingToken: "existing-token", processingLeaseExpiresAt: lease }, { lastErrorCode: "" });
  assert.strictEqual(state.processingToken, "existing-token");
  assert.strictEqual(state.processingLeaseExpiresAt, lease);
});

test("reward null path 11: null umbrellaRewardProcessing is replaced safely", async () => {
  const outcome = await confirmPartnerReceipt("NULL_UMBRELLA", false);
  assert.strictEqual(outcome.order.umbrellaRewardProcessing.status, "COMPLETED");
});

test("reward null path 12: nullable business objects have no dotted-path writes", () => {
  const files = ["cloudfunctions/orderApi/index.js", "cloudfunctions/adminOrderApi/index.js", "cloudfunctions/shared/order-reward-processing.js", "cloudfunctions/shared/reward-service.js"];
  const dotted = /["'](?:rewardProcessing|umbrellaRewardProcessing|paymentDeclaration|paymentReview|refundRequest|refundReview|shippingInfo)\.[^"']+["']\s*:/;
  files.forEach((file) => assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), "utf8"), dotted, file));
  assert.match(fs.readFileSync(path.join(ROOT, "cloudfunctions/orderApi/index.js"), "utf8"), /rewardProcessing: db\.command\.set\(rewardProcessing\)/);
});

let partnerOutcomePromise;
function partnerOutcome() {
  if (!partnerOutcomePromise) partnerOutcomePromise = confirmPartnerReceipt("PARTNER_SECOND_ORDER", false);
  return partnerOutcomePromise;
}

test("reward null path 13: partner second direct reward is 599970 fen", async () => {
  const outcome = await partnerOutcome();
  assert.deepStrictEqual(ledgers(outcome.fixture.db, "DIRECT_REWARD").map((item) => item.amountFen), [599970]);
});

test("reward null path 14: partner CITY reward is 3000 fen", async () => {
  const outcome = await partnerOutcome();
  assert.deepStrictEqual(ledgers(outcome.fixture.db, "CITY_UMBRELLA_REWARD").map((item) => item.amountFen), [3000]);
});

test("reward null path 15: partner PROVINCE reward is 6000 fen", async () => {
  const outcome = await partnerOutcome();
  assert.deepStrictEqual(ledgers(outcome.fixture.db, "PROVINCE_UMBRELLA_REWARD").map((item) => item.amountFen), [6000]);
});

test("reward null path 16: partner direct sequence advances from one to two", async () => {
  const outcome = await partnerOutcome();
  assert.strictEqual(outcome.fixture.db.rows("directRewardSequences")[0].directEligibleOrderCount, 2);
});

test("reward null path 17: partner receipt creates one performance record", async () => {
  const outcome = await partnerOutcome();
  assert.strictEqual(outcome.fixture.db.rows("performanceRecords").filter((item) => item.orderId === outcome.fixture.order._id).length, 1);
});

test("reward null path 18: partner receipt creates exactly one ledger of each type", async () => {
  const outcome = await partnerOutcome();
  assert.deepStrictEqual(ledgers(outcome.fixture.db).map((item) => item.rewardType).sort(), ["CITY_UMBRELLA_REWARD", "DIRECT_REWARD", "PROVINCE_UMBRELLA_REWARD"].sort());
});

let inactiveTraversalPromise;
function inactiveTraversalOutcome() {
  if (inactiveTraversalPromise) return inactiveTraversalPromise;
  inactiveTraversalPromise = (async () => {
    const users = [
      Object.assign(user("D", "C"), { identityLevel: "MEMBER" }),
      Object.assign(user("C", "B"), { participantStatus: "INACTIVE", identityLevel: "DISTRICT" }),
      Object.assign(user("B", "MEMBER"), { identityLevel: "MEMBER" }),
      Object.assign(user("MEMBER", "DISTRICT"), { identityLevel: "MEMBER" }),
      Object.assign(user("DISTRICT", "CITY"), { identityLevel: "DISTRICT" }),
      Object.assign(user("CITY", "PROVINCE"), { identityLevel: "CITY" }),
      Object.assign(user("PROVINCE"), { identityLevel: "PROVINCE" })
    ];
    const value = order("INACTIVE_TRAVERSAL", users[0], 999900);
    value.rewardRuleVersion = "V21_TEAM_UMBRELLA";
    value.rewardProcessing = normalizeRewardProcessing(null, { status: "PENDING", rewardRuleVersion: value.rewardRuleVersion });
    value.performanceConfigSnapshot = { teamPerformanceEligible: true, agentUpgradeEligible: true };
    const profile = (id, level, downline) => Object.assign({ _id: `PROFILE_${id}`, userId: id, identityLevel: level, settlementLevel: "MEMBER", cumulativePersonalPerformanceFen: 0, cumulativeDownlinePerformanceFen: downline || 0, cumulativeDirectValidOrderCount: 0, cumulativeUpgradePersonalPerformanceFen: 0, cumulativeUpgradeDownlinePerformanceFen: downline || 0, cumulativeUpgradeDirectValidOrderCount: 0, directCityAgentCount: 0 }, {});
    const db = dbWith({
      users,
      orders: [value],
      performanceRecords: [{ _id: "TEST_REPL_PERFORMANCE_C", orderId: "HISTORY_C", buyerUserId: "C", performanceFen: 10000 }],
      agentProfiles: [profile("C", "DISTRICT", 10000), profile("B", "MEMBER"), profile("MEMBER", "MEMBER"), profile("DISTRICT", "DISTRICT"), profile("CITY", "CITY"), profile("PROVINCE", "PROVINCE")],
      agentLevelRecords: [], quarterlyPerformance: [], systemSettings: [],
      directRewardSequences: [{ _id: "C", userId: "C", directEligibleOrderCount: 2 }, { _id: "B", userId: "B", directEligibleOrderCount: 4 }],
      rewardLedgers: [{ _id: "TEST_REPL_LEDGER_C", idempotencyKey: "HISTORY:C", userId: "C", amountFen: 1000, rewardType: "TEST_HISTORY" }]
    });
    await processOrderRewards({ db, orderId: value._id });
    return { db, order: value };
  })();
  return inactiveTraversalPromise;
}

test("inactive traversal 1: performance snapshot retains inactive C", async () => {
  const { db, order } = await inactiveTraversalOutcome(); const record = db.rows("performanceRecords").find((item) => item.orderId === order._id);
  assert.deepStrictEqual(record.ancestorUserIds, ["C", "B", "MEMBER", "DISTRICT", "CITY", "PROVINCE"]);
});
test("inactive traversal 2: inactive direct referrer receives no new reward", async () => { const { db, order } = await inactiveTraversalOutcome(); assert.strictEqual(db.rows("rewardLedgers").some((item) => item.sourceOrderId === order._id && item.userId === "C"), false); });
test("inactive traversal 3: direct reward does not transfer to the active grandparent", async () => { const { db, order } = await inactiveTraversalOutcome(); assert.strictEqual(db.rows("rewardLedgers").some((item) => item.sourceOrderId === order._id && item.rewardType === "DIRECT_REWARD"), false); });
test("inactive traversal 4: C and B direct sequences remain unchanged", async () => { const { db } = await inactiveTraversalOutcome(); assert.strictEqual(db.rows("directRewardSequences").find((item) => item.userId === "C").directEligibleOrderCount, 2); assert.strictEqual(db.rows("directRewardSequences").find((item) => item.userId === "B").directEligibleOrderCount, 4); });
test("inactive traversal 5: inactive C aggregate remains historical", async () => { const { db } = await inactiveTraversalOutcome(); const profile = db.rows("agentProfiles").find((item) => item.userId === "C"); assert.strictEqual(profile.cumulativeDownlinePerformanceFen, 10000); assert.strictEqual(profile.cumulativeUpgradeDownlinePerformanceFen, 10000); assert.strictEqual(db.rows("quarterlyPerformance").some((item) => item.userId === "C"), false); });
test("inactive traversal 6: active ancestors continue receiving performance", async () => { const { db } = await inactiveTraversalOutcome(); for (const id of ["B", "MEMBER", "DISTRICT", "CITY", "PROVINCE"]) { const profile = db.rows("agentProfiles").find((item) => item.userId === id); assert.strictEqual(profile.cumulativeDownlinePerformanceFen, 999900, id); } });
test("inactive traversal 7: nearest active CITY receives the fixed umbrella reward", async () => { const { db, order } = await inactiveTraversalOutcome(); const ledger = db.rows("rewardLedgers").find((item) => item.sourceOrderId === order._id && item.rewardType === "CITY_UMBRELLA_REWARD"); assert.strictEqual(ledger.userId, "CITY"); assert.strictEqual(ledger.amountFen, 2000); });
test("inactive traversal 8: nearest active PROVINCE receives the fixed umbrella reward", async () => { const { db, order } = await inactiveTraversalOutcome(); const ledger = db.rows("rewardLedgers").find((item) => item.sourceOrderId === order._id && item.rewardType === "PROVINCE_UMBRELLA_REWARD"); assert.strictEqual(ledger.userId, "PROVINCE"); assert.strictEqual(ledger.amountFen, 5000); });
test("inactive traversal 9: replacement E is absent from the historical chain", async () => { const { db, order } = await inactiveTraversalOutcome(); const record = db.rows("performanceRecords").find((item) => item.orderId === order._id); assert.strictEqual(record.ancestorUserIds.includes("E"), false); });
test("inactive traversal 10: repeated formal processing is financially idempotent", async () => { const { db, order } = await inactiveTraversalOutcome(); const before = clone(db.state); await processOrderRewards({ db, orderId: order._id }); assert.deepStrictEqual(db.state, before); });

(async () => {
  let passed = 0;
  for (const item of cases) {
    try { await item.run(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`); }
  }
  console.log(`\nReward ledger tests: ${passed}/${cases.length} passed`);
  process.exitCode = passed === cases.length ? 0 : 1;
})();
