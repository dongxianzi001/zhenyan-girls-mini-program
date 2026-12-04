const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const ROOT = path.resolve(__dirname, "..", "..");
const TEST_CONTEXT = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const { bindReferralIfEligible } = require(path.join(ROOT, "cloudfunctions", "adminOrderApi", "referral"));

function clone(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") {
    return Object.keys(value).reduce((result, key) => {
      result[key] = clone(value[key]);
      return result;
    }, {});
  }
  return value;
}

function matches(document, query) {
  return Object.keys(query || {}).every((key) => {
    const expected = query[key];
    if (expected && expected.__memoryOperator === "in") {
      return expected.values.includes(document[key]);
    }
    return document[key] === expected;
  });
}

class MemoryQuery {
  constructor(db, state, collectionName, query) {
    this.db = db;
    this.state = state;
    this.collectionName = collectionName;
    this.query = query || {};
    this.take = null;
    this.offset = 0;
    this.order = null;
  }

  where(query) {
    return new MemoryQuery(this.db, this.state, this.collectionName, Object.assign({}, this.query, query));
  }

  limit(value) { this.take = value; return this; }
  skip(value) { this.offset = value; return this; }
  orderBy(field, direction) { this.order = { field, direction }; return this; }

  rows() {
    let rows = (this.state[this.collectionName] || []).filter((item) => matches(item, this.query));
    if (this.order) {
      const multiplier = this.order.direction === "asc" ? 1 : -1;
      rows = rows.slice().sort((left, right) => {
        const leftValue = left[this.order.field] instanceof Date ? left[this.order.field].getTime() : left[this.order.field];
        const rightValue = right[this.order.field] instanceof Date ? right[this.order.field].getTime() : right[this.order.field];
        return leftValue > rightValue ? multiplier : leftValue < rightValue ? -multiplier : 0;
      });
    }
    rows = rows.slice(this.offset);
    if (this.take !== null) rows = rows.slice(0, this.take);
    return rows;
  }

  async get() { return { data: clone(this.rows()) }; }
  async count() { return { total: (this.state[this.collectionName] || []).filter((item) => matches(item, this.query)).length }; }
  async update({ data }) {
    const rows = this.state[this.collectionName] || [];
    let updated = 0;
    rows.forEach((item, index) => {
      if (matches(item, this.query)) {
        rows[index] = Object.assign({}, item, clone(data));
        updated += 1;
      }
    });
    return { stats: { updated } };
  }
}

class MemoryCollection extends MemoryQuery {
  constructor(db, state, collectionName) {
    super(db, state, collectionName, {});
  }

  where(query) {
    return new MemoryQuery(this.db, this.state, this.collectionName, query);
  }

  doc(id) {
    const db = this.db;
    const state = this.state;
    const collectionName = this.collectionName;
    return {
      async update({ data }) {
        const rows = state[collectionName] || [];
        const index = rows.findIndex((item) => item._id === id);
        if (index < 0) throw new Error(`Document not found: ${collectionName}/${id}`);
        rows[index] = Object.assign({}, rows[index], clone(data));
        return { stats: { updated: 1 } };
      },
      async remove() {
        const rows = state[collectionName] || [];
        const index = rows.findIndex((item) => item._id === id);
        if (index >= 0) rows.splice(index, 1);
        return { stats: { removed: index >= 0 ? 1 : 0 } };
      },
      async get() {
        const row = (state[collectionName] || []).find((item) => item._id === id);
        return { data: row ? clone(row) : null };
      }
    };
  }

  async add({ data }) {
    if (this.db.failAddCollection === this.collectionName) {
      throw new Error(`Forced add failure for ${this.collectionName}`);
    }
    const rows = this.state[this.collectionName] || (this.state[this.collectionName] = []);
    if (this.collectionName === "users" && data.inviteCode && rows.some((item) => item.inviteCode === data.inviteCode)) {
      throw new Error("duplicate inviteCode");
    }
    const id = data._id || `${this.collectionName}_${++this.db.nextId}`;
    rows.push(Object.assign({ _id: id }, clone(data)));
    return { _id: id };
  }
}

class MemoryDb {
  constructor(seed, options) {
    this.state = clone(seed || {});
    this.nextId = 0;
    this.failAddCollection = options && options.failAddCollection;
    this.command = {
      in: (values) => ({ __memoryOperator: "in", values: clone(values || []) }),
      set: (value) => clone(value)
    };
  }

  collection(name) { return new MemoryCollection(this, this.state, name); }
  serverDate() { return new Date(); }

  async runTransaction(callback) {
    const transactionState = clone(this.state);
    const transaction = { collection: (name) => new MemoryCollection(this, transactionState, name) };
    const result = await callback(transaction);
    this.state = transactionState;
    return { result };
  }

  rows(name) { return clone(this.state[name] || []); }
  find(name, id) { return this.rows(name).find((item) => item._id === id); }
}

function makeUser(id, options) {
  const values = options || {};
  return Object.assign({
    _id: id,
    openid: `openid_${id}`,
    inviteCode: `${id}1A2B3C4D5`.slice(0, 10).toUpperCase(),
    nickname: id,
    avatarUrl: "",
    status: "active",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastLoginAt: new Date()
  }, values);
}

function makeCandidate(id, userId, referrerUserId, expiresAt) {
  return {
    _id: id,
    userId,
    referrerUserId,
    inviteCode: "A1B2C3D4E5",
    receivedAt: new Date(),
    expiresAt: expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000),
    createdAt: new Date(),
    updatedAt: new Date()
  };
}

function makeCloud(db, identity) {
  return {
    init() {},
    database() { return db; },
    getWXContext() { return { OPENID: identity.openid }; }
  };
}

function loadCloudFunction(relativePath, cloud, replacements) {
  const target = path.join(ROOT, relativePath);
  const resolved = require.resolve(target);
  delete require.cache[resolved];
  const adminIdentityPath = path.join(path.dirname(target), "adminIdentity.js");
  if (fs.existsSync(adminIdentityPath)) delete require.cache[require.resolve(adminIdentityPath)];
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) {
    if (request === "wx-server-sdk") return cloud;
    if (replacements && Object.prototype.hasOwnProperty.call(replacements, request)) return replacements[request];
    return originalRequire.apply(this, arguments);
  };
  try {
    return require(resolved);
  } finally {
    Module.prototype.require = originalRequire;
  }
}

function makeNodeSdk(uid) {
  return {
    SYMBOL_DEFAULT_ENV: Symbol("default-env"),
    init() {
      return {
        auth() {
          return { getUserInfo() { return { uid }; } };
        }
      };
    }
  };
}

async function invoke(api, identity, openid, action, data) {
  identity.openid = openid;
  return api.main(Object.assign({ action }, data || {}), TEST_CONTEXT);
}

async function withRandom(values, callback) {
  const originalRandom = Math.random;
  let index = 0;
  Math.random = () => values[Math.min(index++, values.length - 1)];
  try {
    return await callback();
  } finally {
    Math.random = originalRandom;
  }
}

function assertFailure(result, code) {
  assert.strictEqual(result.success, false, `Expected failure ${code}, got ${JSON.stringify(result)}`);
  assert.strictEqual(result.code, code);
}

const cases = [];
function test(name, callback) { cases.push({ name, callback }); }

test("邀请码由服务端生成、格式正确且不会被客户端覆盖", async () => {
  const db = new MemoryDb({ users: [] });
  const identity = { openid: "" };
  const userApi = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  const first = await invoke(userApi, identity, "openid_new", "ensureUser", { inviteCode: "CLIENTCODE" });
  assert.strictEqual(first.data.user.inviteCode, db.rows("users")[0].inviteCode);
  assert.strictEqual(first.success, true);
  const created = db.rows("users")[0];
  assert.match(created.inviteCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/);
  assert.notStrictEqual(created.inviteCode, "CLIENTCODE");
  await invoke(userApi, identity, "openid_new", "ensureUser", { inviteCode: "OTHERCODE" });
  assert.strictEqual(db.rows("users")[0].inviteCode, created.inviteCode);
});

test("邀请码冲突会重新生成", async () => {
  const db = new MemoryDb({ users: [makeUser("existing", { inviteCode: "AAAAAAAAAA" })] });
  const identity = { openid: "" };
  const userApi = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  const randomValues = Array(10).fill(0).concat(Array(10).fill(1.1 / 32));
  await withRandom(randomValues, () => invoke(userApi, identity, "openid_collision", "ensureUser"));
  const created = db.rows("users").find((item) => item.openid === "openid_collision");
  assert.ok(created && created.inviteCode !== "AAAAAAAAAA");
  assert.match(created.inviteCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/);
});

test("微信A首次 ensureUser 只创建A自己的用户", async () => {
  const db = new MemoryDb({ users: [] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, "openid_wechat_a", "ensureUser");
  assert.strictEqual(result.success, true);
  assert.strictEqual(db.rows("users").length, 1);
  assert.strictEqual(db.rows("users")[0].openid, "openid_wechat_a");
});

test("微信A再次登录只更新A且不新增用户", async () => {
  const a = makeUser("wechat_a", { openid: "openid_wechat_a" });
  const db = new MemoryDb({ users: [a] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, a.openid, "ensureUser");
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.user._id, a._id);
  assert.strictEqual(db.rows("users").length, 1);
});

test("微信B首次登录创建独立用户且ID不同于A", async () => {
  const a = makeUser("wechat_a", { openid: "openid_wechat_a" });
  const db = new MemoryDb({ users: [a] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, "openid_wechat_b", "ensureUser");
  assert.strictEqual(result.success, true);
  assert.notStrictEqual(result.data.user._id, a._id);
  assert.deepStrictEqual(db.rows("users").map((item) => item.openid).sort(), ["openid_wechat_a", "openid_wechat_b"]);
});

test("微信B绝不能返回或更新微信A", async () => {
  const a = makeUser("wechat_a", { openid: "openid_wechat_a", lastLoginAt: new Date("2026-01-01T00:00:00Z") });
  const db = new MemoryDb({ users: [a] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, "openid_wechat_b", "ensureUser", { userId: a._id, openid: a.openid });
  assert.notStrictEqual(result.data.user._id, a._id);
  assert.strictEqual(db.find("users", a._id).lastLoginAt.getTime(), a.lastLoginAt.getTime());
});

test("重复OPENID拒绝登录且不修改任一历史记录", async () => {
  const db = new MemoryDb({ users: [makeUser("a", { openid: "duplicate" }), makeUser("b", { openid: "duplicate" })] });
  const before = db.rows("users");
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, "duplicate", "ensureUser");
  assertFailure(result, "USER_IDENTITY_AMBIGUOUS");
  assert.deepStrictEqual(db.rows("users"), before);
});

test("服务端WXContext缺少OPENID时Fail Closed", async () => {
  const db = new MemoryDb({ users: [] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, "", "ensureUser", { openid: "forged_openid" });
  assertFailure(result, "WECHAT_IDENTITY_NOT_AVAILABLE");
  assert.strictEqual(db.rows("users").length, 0);
});

test("event.openid和event.userId不能覆盖WXContext身份", async () => {
  const a = makeUser("wechat_a", { openid: "openid_wechat_a" });
  const b = makeUser("wechat_b", { openid: "openid_wechat_b" });
  const db = new MemoryDb({ users: [a, b] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, b.openid, "ensureUser", { openid: a.openid, openId: a.openid, userId: a._id });
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.user._id, b._id);
});

test("TEST Seed用户不能成为真实微信用户fallback", async () => {
  const seedUser = makeUser("TEST_USER_MEMBER", { openid: "TEST_OPENID_MEMBER" });
  const db = new MemoryDb({ users: [seedUser] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, "real_wechat_openid", "ensureUser");
  assert.notStrictEqual(result.data.user._id, seedUser._id);
  assert.strictEqual(db.rows("users").find((item) => item.openid === "real_wechat_openid")._id, result.data.user._id);
});

test("同一OPENID并发首次进入最终只保留一条用户记录", async () => {
  const db = new MemoryDb({ users: [] });
  const identity = { openid: "same_concurrent_openid" };
  const api = loadCloudFunction("cloudfunctions/userApi/index.js", makeCloud(db, identity));
  await Promise.all([
    api.main({ action: "ensureUser", openid: "forged_a" }, TEST_CONTEXT),
    api.main({ action: "ensureUser", userId: "forged_b" }, TEST_CONTEXT)
  ]);
  assert.strictEqual(db.rows("users").filter((item) => item.openid === "same_concurrent_openid").length, 1);
});

test("接受邀请只写候选关系，不立即正式绑定", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const b = makeUser("b", { inviteCode: "B1B2C3D4E5" });
  const db = new MemoryDb({ users: [a, b], referralCandidates: [], referralRelations: [] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/referralApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, b.openid, "acceptInvite", { inviteCode: a.inviteCode });
  assert.strictEqual(result.success, true);
  assert.strictEqual(db.find("users", "b").referrerUserId, undefined);
  assert.strictEqual(db.rows("referralCandidates").length, 1);
  assert.strictEqual(db.rows("referralCandidates")[0].referrerUserId, "a");
});

test("未绑定前最后一次有效邀请优先", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const b = makeUser("b", { inviteCode: "B1B2C3D4E5" });
  const c = makeUser("c", { inviteCode: "C1B2C3D4E5" });
  const db = new MemoryDb({ users: [a, b, c], referralCandidates: [], referralRelations: [] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/referralApi/index.js", makeCloud(db, identity));
  await invoke(api, identity, b.openid, "acceptInvite", { inviteCode: a.inviteCode });
  await invoke(api, identity, b.openid, "acceptInvite", { inviteCode: c.inviteCode });
  const candidates = db.rows("referralCandidates");
  assert.strictEqual(candidates.length, 1);
  assert.strictEqual(candidates[0].referrerUserId, "c");
});

test("已有 PAID 历史且无推荐人时邀请确认期永久关闭", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const b = makeUser("b", { inviteCode: "B1B2C3D4E5" });
  const db = new MemoryDb({ users: [a, b], orders: [{ _id: "paid_b", openid: b.openid, status: "PAID", paidAt: new Date() }], referralCandidates: [], referralRelations: [] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/referralApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, b.openid, "acceptInvite", { inviteCode: a.inviteCode });
  assertFailure(result, "INVITE_WINDOW_CLOSED");
  assert.strictEqual(db.rows("referralCandidates").length, 0);
});

test("已有 RECEIVED 历史且无推荐人时不能事后补录上级", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const b = makeUser("b", { inviteCode: "B1B2C3D4E5" });
  const db = new MemoryDb({ users: [a, b], orders: [{ _id: "received_b", openid: b.openid, status: "RECEIVED", paidAt: new Date(), receivedAt: new Date() }], referralCandidates: [], referralRelations: [] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/referralApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, b.openid, "acceptInvite", { inviteCode: a.inviteCode });
  assertFailure(result, "INVITE_WINDOW_CLOSED");
  assert.strictEqual(db.rows("referralCandidates").length, 0);
});

test("已退款订单仍保留首次有效业务事实并关闭邀请确认期", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const b = makeUser("b", { inviteCode: "B1B2C3D4E5" });
  const db = new MemoryDb({ users: [a, b], orders: [{ _id: "refunded_b", openid: b.openid, status: "REFUNDED", paidAt: new Date(), refundedAt: new Date() }], referralCandidates: [], referralRelations: [] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/referralApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, b.openid, "acceptInvite", { inviteCode: a.inviteCode });
  assertFailure(result, "INVITE_WINDOW_CLOSED");
});

test("推荐信息对已参与用户返回无资格且不自动删除历史候选", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const b = makeUser("b", { inviteCode: "B1B2C3D4E5" });
  const candidate = makeCandidate("wrong_candidate_b", "b", "a");
  const db = new MemoryDb({ users: [a, b], orders: [{ _id: "paid_b", openid: b.openid, status: "PAID", paidAt: new Date() }], referralCandidates: [candidate], referralRelations: [] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/referralApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, b.openid, "getMyReferralInfo");
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.canAcceptInvite, false);
  assert.strictEqual(result.data.candidate, null);
  assert.strictEqual(db.rows("referralCandidates").length, 1);
});

test("客户端伪造邀请资格或用户ID不能绕过服务端订单校验", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const b = makeUser("b", { inviteCode: "B1B2C3D4E5" });
  const db = new MemoryDb({ users: [a, b], orders: [{ _id: "paid_b", openid: b.openid, status: "PAID", paidAt: new Date() }], referralCandidates: [], referralRelations: [] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/referralApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, b.openid, "acceptInvite", { inviteCode: a.inviteCode, canAcceptInvite: true, userId: "a" });
  assertFailure(result, "INVITE_WINDOW_CLOSED");
  assert.strictEqual(db.rows("referralCandidates").length, 0);
});

test("付款确认保留候选关系，不提前正式绑定", async () => {
  const a = makeUser("a");
  const b = makeUser("b");
  const order = {
    _id: "order_1",
    orderNo: "TEST_REFERRAL_1",
    openid: b.openid,
    status: "PAYMENT_REVIEW",
    expiresAt: new Date(Date.now() + 30 * 60 * 1000)
  };
  const db = new MemoryDb({
    users: [a, b],
    orders: [order],
    referralCandidates: [makeCandidate("candidate_b", "b", "a")],
    referralRelations: [],
    systemSettings: [
      { _id: "admin_uids", key: "adminUids", value: ["test_admin_uid"] },
      { _id: "admin_openids", key: "adminOpenids", value: [] },
      { _id: "dev_payment", key: "allowDevPaymentSimulation", value: true }
    ]
  });
  const identity = { openid: "" };
  const api = loadCloudFunction(
    "cloudfunctions/adminOrderApi/index.js",
    makeCloud(db, identity),
    { "@cloudbase/node-sdk": makeNodeSdk("test_admin_uid") }
  );
  const response = await api.main({ action: "confirmPayment", orderId: order._id }, TEST_CONTEXT);
  assert.strictEqual(response.success, true);
  assert.strictEqual(response.data.order.status, "PAID");
  assert.strictEqual(response.data.referral.bound, false);
  assert.strictEqual(response.data.referral.reason, "PENDING_RECEIPT");
  const boundUser = db.find("users", "b");
  assert.strictEqual(boundUser.referrerUserId, undefined);
  assert.strictEqual(db.rows("referralRelations").length, 0);
  assert.strictEqual(db.rows("referralCandidates").length, 1);
});

test("已正式绑定后不能被新邀请码覆盖", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const b = makeUser("b", { referrerUserId: "a" });
  const c = makeUser("c", { inviteCode: "C1B2C3D4E5" });
  const db = new MemoryDb({ users: [a, b, c], referralCandidates: [], referralRelations: [{ _id: "relation_b", userId: "b", referrerUserId: "a" }] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/referralApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, b.openid, "acceptInvite", { inviteCode: c.inviteCode });
  assertFailure(result, "REFERRAL_ALREADY_BOUND");
  assert.strictEqual(db.find("users", "b").referrerUserId, "a");
});

test("自荐被拒绝且不会产生候选关系", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const db = new MemoryDb({ users: [a], referralCandidates: [], referralRelations: [] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/referralApi/index.js", makeCloud(db, identity));
  const result = await invoke(api, identity, a.openid, "acceptInvite", { inviteCode: a.inviteCode });
  assertFailure(result, "REFERRAL_SELF_NOT_ALLOWED");
  assert.strictEqual(db.rows("referralCandidates").length, 0);
  assert.strictEqual(db.find("users", "a").referrerUserId, undefined);
});

test("二人环形关系被正式绑定模块阻断", async () => {
  const a = makeUser("a");
  const b = makeUser("b", { referrerUserId: "a" });
  const db = new MemoryDb({ users: [a, b], referralCandidates: [makeCandidate("candidate_a", "a", "b")], referralRelations: [{ _id: "relation_b", userId: "b", referrerUserId: "a" }] });
  const result = await bindReferralIfEligible({ db, userId: "a", orderId: "order_cycle_1", orderNo: "TEST_REFERRAL_CYCLE_1" });
  assert.strictEqual(result.reason, "cycleDetected");
  assert.strictEqual(db.find("users", "a").referrerUserId, undefined);
  assert.strictEqual(db.rows("referralRelations").length, 1);
});

test("多级环形关系被正式绑定模块阻断", async () => {
  const a = makeUser("a");
  const b = makeUser("b", { referrerUserId: "a" });
  const c = makeUser("c", { referrerUserId: "b" });
  const d = makeUser("d", { referrerUserId: "c" });
  const db = new MemoryDb({
    users: [a, b, c, d],
    referralCandidates: [makeCandidate("candidate_a", "a", "d")],
    referralRelations: [
      { _id: "relation_b", userId: "b", referrerUserId: "a" },
      { _id: "relation_c", userId: "c", referrerUserId: "b" },
      { _id: "relation_d", userId: "d", referrerUserId: "c" }
    ]
  });
  const result = await bindReferralIfEligible({ db, userId: "a", orderId: "order_cycle_2", orderNo: "TEST_REFERRAL_CYCLE_2" });
  assert.strictEqual(result.reason, "cycleDetected");
  assert.strictEqual(db.find("users", "a").referrerUserId, undefined);
});

test("付款节点不处理过期候选关系", async () => {
  const a = makeUser("a");
  const b = makeUser("b");
  const expired = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  const order = { _id: "order_expired", orderNo: "TEST_REFERRAL_EXPIRED", openid: b.openid, status: "PAYMENT_REVIEW", expiresAt: new Date(Date.now() + 30 * 60 * 1000) };
  const db = new MemoryDb({
    users: [a, b], orders: [order], referralCandidates: [makeCandidate("candidate_b", "b", "a", expired)], referralRelations: [],
    systemSettings: [{ _id: "admin_uids", key: "adminUids", value: ["test_admin_uid"] }, { _id: "admin_openids", key: "adminOpenids", value: [] }, { _id: "dev_payment", key: "allowDevPaymentSimulation", value: true }]
  });
  const api = loadCloudFunction("cloudfunctions/adminOrderApi/index.js", makeCloud(db, { openid: "" }), { "@cloudbase/node-sdk": makeNodeSdk("test_admin_uid") });
  const response = await api.main({ action: "confirmPayment", orderId: order._id }, TEST_CONTEXT);
  assert.strictEqual(response.success, true);
  assert.strictEqual(response.data.order.status, "PAID");
  assert.strictEqual(response.data.referral.reason, "PENDING_RECEIPT");
  assert.strictEqual(db.find("users", "b").referrerUserId, undefined);
  assert.strictEqual(db.rows("referralRelations").length, 0);
  assert.strictEqual(db.rows("referralCandidates").length, 1);
});

test("没有候选推荐人时绑定服务正常返回且不创建关系", async () => {
  const a = makeUser("a");
  const order = { _id: "order_none", orderNo: "TEST_REFERRAL_NONE", openid: a.openid, status: "PAYMENT_REVIEW", expiresAt: new Date(Date.now() + 30 * 60 * 1000) };
  const db = new MemoryDb({
    users: [a], orders: [order], referralCandidates: [], referralRelations: [],
    systemSettings: [{ _id: "admin_uids", key: "adminUids", value: ["test_admin_uid"] }, { _id: "admin_openids", key: "adminOpenids", value: [] }, { _id: "dev_payment", key: "allowDevPaymentSimulation", value: true }]
  });
  const api = loadCloudFunction("cloudfunctions/adminOrderApi/index.js", makeCloud(db, { openid: "" }), { "@cloudbase/node-sdk": makeNodeSdk("test_admin_uid") });
  const response = await api.main({ action: "confirmPayment", orderId: order._id }, TEST_CONTEXT);
  assert.strictEqual(response.success, true);
  assert.strictEqual(response.data.order.status, "PAID");
  assert.strictEqual(response.data.referral.reason, "PENDING_RECEIPT");
  assert.strictEqual(db.rows("referralRelations").length, 0);
});

test("重复调用绑定服务只保留一条正式关系", async () => {
  const a = makeUser("a");
  const b = makeUser("b");
  const db = new MemoryDb({ users: [a, b], referralCandidates: [makeCandidate("candidate_b", "b", "a")], referralRelations: [] });
  const first = await bindReferralIfEligible({ db, userId: "b", orderId: "order_repeat", orderNo: "TEST_REFERRAL_REPEAT" });
  const second = await bindReferralIfEligible({ db, userId: "b", orderId: "order_repeat", orderNo: "TEST_REFERRAL_REPEAT" });
  assert.strictEqual(first.bound, true);
  assert.strictEqual(second.alreadyBound, true);
  assert.strictEqual(db.rows("referralRelations").filter((item) => item.userId === "b").length, 1);
});

test("同一订单支付回调重复执行保持幂等", async () => {
  const a = makeUser("a");
  const b = makeUser("b");
  const db = new MemoryDb({ users: [a, b], referralCandidates: [makeCandidate("candidate_b", "b", "a")], referralRelations: [] });
  await bindReferralIfEligible({ db, userId: "b", orderId: "same_paid_order", orderNo: "TEST_REFERRAL_PAID" });
  const repeated = await bindReferralIfEligible({ db, userId: "b", orderId: "same_paid_order", orderNo: "TEST_REFERRAL_PAID" });
  assert.strictEqual(repeated.reason, "alreadyBound");
  assert.strictEqual(db.rows("referralRelations").length, 1);
});

test("事务中关系凭证写入失败时不会留下半条关系", async () => {
  const a = makeUser("a");
  const b = makeUser("b");
  const db = new MemoryDb({ users: [a, b], referralCandidates: [makeCandidate("candidate_b", "b", "a")], referralRelations: [] }, { failAddCollection: "referralRelations" });
  await assert.rejects(
    () => bindReferralIfEligible({ db, userId: "b", orderId: "order_rollback", orderNo: "TEST_REFERRAL_ROLLBACK" }),
    /Forced add failure/
  );
  assert.strictEqual(db.find("users", "b").referrerUserId, undefined);
  assert.strictEqual(db.rows("referralRelations").length, 0);
  assert.strictEqual(db.rows("referralCandidates").length, 1);
});

test("普通用户接口忽略任意 userId 参数，只返回自己的推荐信息", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const b = makeUser("b", { inviteCode: "B1B2C3D4E5" });
  const c = makeUser("c", { referrerUserId: "a" });
  const db = new MemoryDb({ users: [a, b, c], referralCandidates: [], referralRelations: [{ _id: "relation_c", userId: "c", referrerUserId: "a" }] });
  const identity = { openid: "" };
  const api = loadCloudFunction("cloudfunctions/referralApi/index.js", makeCloud(db, identity));
  const info = await invoke(api, identity, b.openid, "getMyReferralInfo", { userId: "a" });
  const list = await invoke(api, identity, b.openid, "listMyDirectReferrals", { userId: "a", pageSize: 50 });
  assert.strictEqual(info.success, true);
  assert.strictEqual(info.data.inviteCode, b.inviteCode);
  assert.strictEqual(info.data.directCount, 0);
  assert.strictEqual(list.success, true);
  assert.deepStrictEqual(list.data.list, []);
  assert.strictEqual(JSON.stringify(info.data).includes(a.openid), false);
});

test("管理员用户接口读取推荐关系且未提供人工改关系 action", async () => {
  const a = makeUser("a", { inviteCode: "A1B2C3D4E5" });
  const b = makeUser("b", { inviteCode: "B1B2C3D4E5", referrerUserId: "a", referralBoundAt: new Date() });
  const db = new MemoryDb({
    users: [a, b],
    orders: [],
    addresses: [],
    referralCandidates: [],
    referralRelations: [{ _id: "relation_b", userId: "b", referrerUserId: "a" }],
    systemSettings: [{ _id: "admin_uids", key: "adminUids", value: ["test_admin_uid"] }, { _id: "admin_openids", key: "adminOpenids", value: [] }]
  });
  const cloud = makeCloud(db, { openid: "" });
  const api = loadCloudFunction(
    "cloudfunctions/adminUserApi/index.js",
    cloud,
    { "@cloudbase/node-sdk": makeNodeSdk("test_admin_uid") }
  );
  const response = await api.main({ action: "getUserDetail", userId: "b" }, TEST_CONTEXT);
  assert.strictEqual(response.success, true);
  assert.strictEqual(response.data.referral.inviteCode, b.inviteCode);
  assert.strictEqual(response.data.referral.referrer.nickname, a.nickname);
  assert.strictEqual(response.data.referral.directCount, 0);

  const source = fs.readFileSync(path.join(ROOT, "cloudfunctions", "adminUserApi", "index.js"), "utf8");
  assert.match(source, /referral:\s*await getReferralInfo\(user\)/);
  assert.match(source, /inviteCode:/);
  assert.match(source, /directCount:/);
  assert.doesNotMatch(source, /setReferrer|changeReferrer|unbindReferral/);
  assert.doesNotMatch(source, /case\s+"(?:setReferrer|changeReferrer|unbindReferral)"/);
});

(async () => {
  let passed = 0;
  const failed = [];
  console.log("推荐关系 V1 自动验收（内存数据库，不连接 CloudBase）\n");
  for (const item of cases) {
    try {
      await item.callback();
      passed += 1;
      console.log(`PASS ${item.name}`);
    } catch (error) {
      failed.push({ name: item.name, error });
      console.error(`FAIL ${item.name}`);
      console.error(`  ${error && error.stack || error}`);
    }
  }
  console.log(`\n结果：${passed}/${cases.length} 通过，${failed.length} 失败`);
  process.exitCode = failed.length ? 1 : 0;
})();
