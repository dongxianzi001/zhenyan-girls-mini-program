const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");
const { pathToFileURL } = require("url");

const ROOT = path.resolve(__dirname, "..", "..");
const source = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const replacementSource = source("cloudfunctions/shared/replacement-service.js");
const adminSource = source("cloudfunctions/adminRewardApi/index.js");
const rewardClientSource = source("admin-web/src/services/reward.js");
const cloudClientSource = source("admin-web/src/services/cloud.js");
const pageSource = source("admin-web/src/views/ReplacementReviewPage.vue");
const { approveReplacementInTransaction } = require(path.join(ROOT, "cloudfunctions", "shared", "replacement-service"));

function clone(value) {
  if (value instanceof Date) return new Date(value);
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  return value;
}
function matches(row, query) { return Object.entries(query || {}).every(([key, value]) => row[key] === value); }
function applyUpdate(row, data) {
  const next = Object.assign({}, row);
  for (const [key, value] of Object.entries(data || {})) {
    const wholeSet = value && value.__wholeObjectSet === true;
    const plainObject = value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
    if (row[key] === null && plainObject && !wholeSet) throw new Error(`PathNotViable: ${key}`);
    next[key] = clone(wholeSet ? value.value : value);
  }
  return next;
}
class Query {
  constructor(db, state, name, query) { this.db = db; this.state = state; this.name = name; this.query = query || {}; this.maximum = null; }
  where(query) { return new Query(this.db, this.state, this.name, Object.assign({}, this.query, query)); }
  limit(value) { this.maximum = value; return this; }
  async get() { let rows = (this.state[this.name] || []).filter((row) => matches(row, this.query)); if (this.maximum !== null) rows = rows.slice(0, this.maximum); return { data: clone(rows) }; }
}
class Collection extends Query {
  constructor(db, state, name) { super(db, state, name, {}); }
  where(query) { return new Query(this.db, this.state, this.name, query); }
  doc(id) {
    return {
      update: async ({ data }) => { this.db.beforeWrite(); const rows = this.state[this.name] || []; const index = rows.findIndex((row) => row._id === id); if (index < 0) throw new Error(`missing ${this.name}/${id}`); rows[index] = applyUpdate(rows[index], data); },
      remove: async () => { this.db.beforeWrite(); const rows = this.state[this.name] || []; const index = rows.findIndex((row) => row._id === id); if (index >= 0) rows.splice(index, 1); }
    };
  }
  async add({ data }) { this.db.beforeWrite(); const rows = this.state[this.name] || (this.state[this.name] = []); rows.push(Object.assign({ _id: `${this.name}-${rows.length + 1}` }, clone(data))); }
}
class Db {
  constructor(seed, failAtWrite) { this.state = clone(seed); this.failAtWrite = failAtWrite || 0; this.writes = 0; }
  beforeWrite() { this.writes += 1; if (this.writes === this.failAtWrite) throw new Error("forced transaction failure"); }
  collection(name) { return new Collection(this, this.state, name); }
  get command() { return { set: (value) => ({ __wholeObjectSet: true, value: clone(value) }) }; }
  serverDate() { return new Date("2026-09-04T00:00:00Z"); }
  async runTransaction(callback) { const state = clone(this.state); const result = await callback({ collection: (name) => new Collection(this, state, name) }); this.state = state; return { result }; }
  rows(name) { return clone(this.state[name] || []); }
}
function user(id, referrerUserId, extra) { return Object.assign({ _id: id, participantStatus: "ACTIVE", identityLevel: "MEMBER", referrerUserId: referrerUserId || "" }, extra || {}); }
function seed() {
  return {
    users: [user("B", "UP"), user("UP"), user("C", "B", { identityLevel: "DISTRICT" }), user("D", "C"), user("E")],
    replacementRecords: [{ _id: "R", status: "PENDING", originalUserId: "C", replacementUserId: "E", referrerUserId: "B", beforeSnapshot: null, afterSnapshot: null }],
    referralRelations: [{ _id: "C-B", userId: "C", referrerUserId: "B" }, { _id: "D-C", userId: "D", referrerUserId: "C" }],
    referralCandidates: [{ _id: "E-candidate", userId: "E", referrerUserId: "UP" }],
    orders: [], performanceRecords: [], rewardLedgers: [], wallets: [], walletRecords: [], directRewardSequences: [], adminAuditLogs: [],
    systemSettings: [{ _id: "admin-uids", key: "adminUids", value: ["ADMIN_UID"] }, { _id: "admin-openids", key: "adminOpenids", value: [] }]
  };
}
async function approve(db) {
  return db.runTransaction(async (transaction) => approveReplacementInTransaction({
    db,
    transaction,
    record: (await transaction.collection("replacementRecords").where({ _id: "R" }).limit(1).get()).data[0],
    reviewedBy: "ADMIN_UID",
    reviewRemark: "approved"
  }));
}
function loadAdminRewardApi(db) {
  const target = path.join(ROOT, "cloudfunctions", "adminRewardApi", "index.js");
  const identityTarget = path.join(ROOT, "cloudfunctions", "adminRewardApi", "adminIdentity.js");
  delete require.cache[require.resolve(target)];
  delete require.cache[require.resolve(identityTarget)];
  const cloud = { DYNAMIC_CURRENT_ENV: "test", init() {}, database() { return db; } };
  const tcb = { SYMBOL_DEFAULT_ENV: "test", init() { return { auth() { return { getUserInfo() { return { uid: "ADMIN_UID" }; } }; } }; } };
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) {
    if (request === "wx-server-sdk") return cloud;
    if (request === "@cloudbase/node-sdk") return tcb;
    return originalRequire.apply(this, arguments);
  };
  try { return require(target); } finally { Module.prototype.require = originalRequire; }
}

const cases = [];
const test = (name, run) => cases.push({ name, run });
test("1 replacement list uses adminRewardApi/listReplacementRecords", () => assert.match(rewardClientSource, /call\("listReplacementRecords", options\)/));
test("2 replacement detail uses adminRewardApi/getReplacementRecordDetail", () => assert.match(rewardClientSource, /call\("getReplacementRecordDetail", \{ recordId \}\)/));
test("3 replacement approval uses adminRewardApi/approveReplacementRecord", () => assert.match(rewardClientSource, /call\("approveReplacementRecord", \{ recordId, reviewRemark \}\)/));
test("4 replacement rejection uses adminRewardApi/rejectReplacementRecord", () => assert.match(rewardClientSource, /call\("rejectReplacementRecord", \{ recordId, reviewRemark \}\)/));
test("5 replacement review client is fixed to adminRewardApi", () => { assert.match(rewardClientSource, /callCloudFunction\("adminRewardApi"/); assert.doesNotMatch(rewardClientSource, /adminAgentApi|replacementApi/); });
test("6 page sends the selected record id and review remark", () => assert.match(pageSource, /approveReplacementRecord\(detail\.value\.record\._id, result\.value \|\| ""\)/));
test("7 server router exposes all four replacement review actions", () => ["listReplacementRecords", "getReplacementRecordDetail", "approveReplacementRecord", "rejectReplacementRecord"].forEach((action) => assert.match(adminSource, new RegExp(`input\\.action === "${action}"`))));
test("8 approval completes all reads before the first write", () => assert.ok(replacementSource.indexOf("const candidates = await") < replacementSource.indexOf("doc(originalUserId).update")));
test("9 approval writes the replacement record once", () => assert.strictEqual((replacementSource.match(/collection\(REPLACEMENTS\)\.doc\(record\._id\)\.update/g) || []).length, 1));
test("10 admin approval does not issue a second record update", () => assert.doesNotMatch(adminSource.slice(adminSource.indexOf("async function approveReplacementRecord"), adminSource.indexOf("async function rejectReplacementRecord")), /doc\(recordId\)\.update/));
test("11 approval uses bounded transaction retry", () => assert.match(adminSource, /runTransactionWithRetry\(db,[\s\S]*?step: "approve-replacement"/));
test("12 rejection uses bounded transaction retry", () => assert.match(adminSource, /runTransactionWithRetry\(db,[\s\S]*?step: "reject-replacement"/));
test("13 backend business errors keep their code and message", () => assert.match(adminSource, /if \(error\.isBusinessError\) return failure\(error\.code, error\.message\)/));
test("14 admin forbidden dispatch behavior remains", () => assert.match(cloudClientSource, /error\.code === "ADMIN_FORBIDDEN"[\s\S]*admin-forbidden/));
test("15 successful approval preserves V2.1 tree and identity semantics", async () => { const db = new Db(seed()); await approve(db); const users = Object.fromEntries(db.rows("users").map((item) => [item._id, item])); assert.strictEqual(users.C.participantStatus, "INACTIVE"); assert.strictEqual(users.C.identityLevel, "DISTRICT"); assert.strictEqual(users.C.referrerUserId, "B"); assert.strictEqual(users.E.identityLevel, "MEMBER"); assert.strictEqual(users.E.referrerUserId, "B"); assert.strictEqual(users.D.referrerUserId, "C"); });
test("16 approval does not touch financial or performance collections", async () => { const db = new Db(seed()); const names = ["orders", "performanceRecords", "rewardLedgers", "wallets", "walletRecords", "directRewardSequences"]; const before = names.map((name) => db.rows(name)); await approve(db); assert.deepStrictEqual(names.map((name) => db.rows(name)), before); });
test("17 approval stores reviewer and snapshots in the atomic record update", async () => { const db = new Db(seed()); await approve(db); const record = db.rows("replacementRecords")[0]; assert.strictEqual(record.status, "APPROVED"); assert.strictEqual(record.reviewedBy, "ADMIN_UID"); assert.strictEqual(record.reviewRemark, "approved"); assert.ok(record.reviewedAt); assert.ok(record.beforeSnapshot); assert.ok(record.afterSnapshot); });
test("18 approval failure rolls back the tree", async () => { const db = new Db(seed(), 4); const before = clone(db.state.users); await assert.rejects(() => approve(db), /forced transaction failure/); assert.deepStrictEqual(db.state.users, before); });
test("19 approval failure leaves replacement record pending", async () => { const db = new Db(seed(), 4); await assert.rejects(() => approve(db)); assert.strictEqual(db.rows("replacementRecords")[0].status, "PENDING"); });
test("20 rejection keeps status and audit write in one transaction", () => { const block = adminSource.slice(adminSource.indexOf("async function rejectReplacementRecord"), adminSource.indexOf("async function userMap")); assert.match(block, /runTransactionWithRetry/); assert.match(block, /REJECT_REPLACEMENT/); });
test("20a null snapshots are replaced with whole-field set operations", async () => { const db = new Db(seed()); await approve(db); const record = db.rows("replacementRecords")[0]; assert.strictEqual(record.afterSnapshot.original.userId, "C"); assert.strictEqual(record.afterSnapshot.replacement.userId, "E"); });
test("20b snapshot fields never use dotted child updates", () => { assert.doesNotMatch(replacementSource, /["'](?:beforeSnapshot|afterSnapshot)\./); assert.match(replacementSource, /afterSnapshot:\s*setWholeObject\(db, afterSnapshot\)/); });
test("20c after snapshot records relation and zero business deltas", async () => { const db = new Db(seed()); await approve(db); const snapshot = db.rows("replacementRecords")[0].afterSnapshot; assert.deepStrictEqual(snapshot.relationSemantics, { originalChildrenMoved: false, originalChildrenRemainWithUserId: "C" }); assert.deepStrictEqual(snapshot.businessDelta, { order: 0, performance: 0, reward: 0, wallet: 0, directRewardSequence: 0 }); });
test("20d PathNotViable is not classified as retryable", () => { const retry = require(path.join(ROOT, "cloudfunctions", "shared", "transaction-retry")); assert.strictEqual(retry.normalizeTransactionErrorCode(new Error("[FailedOperation.Update] PathNotViable")), ""); });
test("20e busy and conflict remain the only retryable transaction families", () => { const retry = require(path.join(ROOT, "cloudfunctions", "shared", "transaction-retry")); assert.strictEqual(retry.normalizeTransactionErrorCode(new Error("ResourceUnavailable.TransactionBusy")), "TRANSACTION_BUSY"); assert.strictEqual(retry.normalizeTransactionErrorCode(new Error("ResourceUnavailable.TransactionConflict")), "TRANSACTION_CONFLICT"); });
test("20f completed approval remains idempotent", async () => { const db = new Db(seed()); await approve(db); const before = clone(db.state); await approve(db); assert.deepStrictEqual(db.state, before); });
test("20g formal approval writes its audit record in the same transaction", async () => { const db = new Db(seed()); const result = await loadAdminRewardApi(db).main({ action: "approveReplacementRecord", recordId: "R", reviewRemark: "approved" }); assert.strictEqual(result.success, true); assert.strictEqual(db.rows("adminAuditLogs").length, 1); assert.strictEqual(db.rows("adminAuditLogs")[0].action, "APPROVE_REPLACEMENT"); });
test("20h failed formal approval rolls back tree record and audit", async () => { const db = new Db(seed(), 6); const before = clone(db.state); const result = await loadAdminRewardApi(db).main({ action: "approveReplacementRecord", recordId: "R" }); assert.strictEqual(result.success, false); assert.deepStrictEqual(db.state, before); });
test("20i failed formal rejection leaves the pending record unchanged", async () => { const db = new Db(seed(), 2); const result = await loadAdminRewardApi(db).main({ action: "rejectReplacementRecord", recordId: "R", reviewRemark: "reject" }); assert.strictEqual(result.success, false); assert.strictEqual(db.rows("replacementRecords")[0].status, "PENDING"); assert.strictEqual(db.rows("adminAuditLogs").length, 0); });

(async () => {
  const policy = await import(pathToFileURL(path.join(ROOT, "admin-web", "src", "services", "cloud-error-policy.js")).href);
  test("21 business safe message is shown and retained", () => { const error = policy.createCloudFunctionError("adminRewardApi", { action: "approveReplacementRecord" }, { code: "REPLACEMENT_NOT_FOUND", message: "顶替申请不存在" }); assert.strictEqual(error.message, "顶替申请不存在"); assert.strictEqual(error.safeMessage, "顶替申请不存在"); });
  test("22 INTERNAL_ERROR keeps generic UI text and diagnostic safe message", () => { const error = policy.createCloudFunctionError("adminRewardApi", { action: "approveReplacementRecord" }, { code: "INTERNAL_ERROR", message: "审批事务执行失败" }); assert.strictEqual(error.message, "服务暂不可用，请稍后重试"); assert.strictEqual(error.safeMessage, "审批事务执行失败"); });
  test("23 development diagnostic contains only approved fields", () => { const entries = []; const error = policy.createCloudFunctionError("adminRewardApi", { action: "approveReplacementRecord", password: "secret", openid: "private" }, { code: "INTERNAL_ERROR", message: "safe" }); policy.reportCloudFunctionError(error, true, { error: (...args) => entries.push(args) }); assert.deepStrictEqual(Object.keys(entries[0][1]).sort(), ["action", "code", "functionName", "safeMessage"]); assert.doesNotMatch(JSON.stringify(entries), /password|openid|secret|private/); });
  test("24 production emits no diagnostic console entry", () => { const entries = []; policy.reportCloudFunctionError(new Error("hidden"), false, { error: (...args) => entries.push(args) }); assert.strictEqual(entries.length, 0); });
  let passed = 0;
  for (const item of cases) { await item.run(); passed += 1; console.log(`PASS ${item.name}`); }
  console.log(`Replacement approval tests: ${passed}/${cases.length} PASS`);
})().catch((error) => { console.error(error); process.exitCode = 1; });
