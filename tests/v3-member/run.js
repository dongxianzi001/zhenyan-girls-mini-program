const assert = require("assert");
const Module = require("module");
const { MEMBERS, INITIAL_IDENTITIES, ensureV3Member } = require("../../cloudfunctions/shared/v3-member");

function memoryDb() {
  let rows = { [MEMBERS]: [], [INITIAL_IDENTITIES]: [] };
  let clock = new Date("2026-10-31T04:30:00Z");
  let failOnAdd = "";
  let conflicts = 0;
  let duplicateAfterCommit = false;
  return {
    serverDate: () => new Date(clock),
    setClock: (value) => { clock = new Date(value); },
    data: () => structuredClone(rows),
    corrupt: (name, row) => { rows[name].push(row); },
    failOn: (name) => { failOnAdd = name; },
    conflictOnce: () => { conflicts = 1; },
    duplicateAfterCommitOnce: () => { duplicateAfterCommit = true; },
    async runTransaction(callback) {
      if (conflicts) { conflicts -= 1; const error = new Error("ResourceUnavailable.TransactionConflict"); throw error; }
      const pending = structuredClone(rows);
      const transaction = { collection(name) { return {
        where(query) { return { limit() { return { async get() { return { data: pending[name].filter((item) => item._id === query._id) }; } }; } }; },
        async add({ data }) {
          if (name === failOnAdd) throw new Error("SIMULATED_WRITE_FAILURE");
          if (pending[name].some((item) => item._id === data._id)) throw new Error("DUPLICATE_ID");
          pending[name].push(structuredClone(data));
          return { _id: data._id };
        }
      }; } };
      const result = await callback(transaction);
      rows = pending;
      if (duplicateAfterCommit) { duplicateAfterCommit = false; throw new Error("E11000 duplicate key"); }
      return { result };
    }
  };
}

async function main() {
  const db = memoryDb();
  const first = await ensureV3Member({ db, userId: "old-user" });
  assert.strictEqual(first.created, true);
  assert.strictEqual(first.member.domain, "V3");
  assert.strictEqual(first.member.identityLevel, "MEMBER");
  assert.strictEqual(first.member.lifetimePerformanceFen, 0);
  assert.strictEqual(Object.hasOwn(first.member, "referrerUserId"), false);
  assert.strictEqual(Object.hasOwn(first.member, "availableBalanceFen"), false);
  const identity = db.data()[INITIAL_IDENTITIES][0];
  assert.strictEqual(identity.type, "INITIAL_MEMBER");
  assert.strictEqual(identity.effectiveAt.toISOString(), "2026-10-31T04:30:00.000Z");
  db.setClock("2026-11-01T00:00:00Z");
  assert.strictEqual((await ensureV3Member({ db, userId: "old-user" })).created, false);
  assert.strictEqual(db.data()[MEMBERS].length, 1);
  assert.deepStrictEqual(db.data()[INITIAL_IDENTITIES], [identity]);
  const broken = memoryDb();
  broken.corrupt(MEMBERS, { _id: "V3_MEMBER:x", userId: "x", domain: "V3" });
  await assert.rejects(ensureV3Member({ db: broken, userId: "x" }), { code: "V3_MEMBER_INCONSISTENT" });
  assert.strictEqual(broken.data()[INITIAL_IDENTITIES].length, 0);
  const invalidProof = memoryDb();
  invalidProof.corrupt(MEMBERS, { _id: "V3_MEMBER:x", userId: "x", domain: "V3", identityLevel: "MEMBER", lifetimePerformanceFen: 0 });
  invalidProof.corrupt(INITIAL_IDENTITIES, { _id: "INITIAL_MEMBER:x", userId: "x", domain: "V3", memberId: "V3_MEMBER:x", type: "INITIAL_MEMBER", level: "PROVINCE", createdAt: new Date(), effectiveAt: new Date() });
  await assert.rejects(ensureV3Member({ db: invalidProof, userId: "x" }), { code: "V3_MEMBER_INCONSISTENT" });
  const failed = memoryDb();
  failed.failOn(INITIAL_IDENTITIES);
  await assert.rejects(ensureV3Member({ db: failed, userId: "x" }), /SIMULATED_WRITE_FAILURE/);
  assert.strictEqual(failed.data()[MEMBERS].length, 0);
  const retry = memoryDb();
  retry.conflictOnce();
  assert.strictEqual((await ensureV3Member({ db: retry, userId: "x" })).created, true);
  assert.strictEqual(retry.data()[MEMBERS].length, 1);
  assert.strictEqual(retry.data()[INITIAL_IDENTITIES].length, 1);
  const concurrent = memoryDb();
  concurrent.duplicateAfterCommitOnce();
  assert.strictEqual((await ensureV3Member({ db: concurrent, userId: "x" })).created, false);
  assert.strictEqual(concurrent.data()[MEMBERS].length, 1);
  assert.strictEqual(concurrent.data()[INITIAL_IDENTITIES].length, 1);
  await assert.rejects(ensureV3Member({ db, userId: " " }), { code: "V3_MEMBER_USER_INVALID" });

  const apiDb = memoryDb();
  let userReads = 0;
  let duplicateUsers = false;
  let account = { _id: "trusted-user", openid: "trusted-openid", identityLevel: "PROVINCE" };
  apiDb.collection = (name) => {
    assert.strictEqual(name, "users");
    userReads += 1;
    return { where: (query) => ({ limit: () => ({ get: async () => ({ data: query.openid === "trusted-openid" ? [account].concat(duplicateUsers ? [{ _id: "duplicate-user", openid: "trusted-openid" }] : []) : [] }) }) }) };
  };
  const cloud = { DYNAMIC_CURRENT_ENV: "mock", init() {}, database: () => apiDb, getWXContext: () => ({ OPENID: "trusted-openid" }) };
  const originalRequire = Module.prototype.require;
  let api;
  try {
    Module.prototype.require = function (name) { return name === "wx-server-sdk" ? cloud : originalRequire.apply(this, arguments); };
    api = require("../../cloudfunctions/userApi/index");
  } finally { Module.prototype.require = originalRequire; }
  const previousEnv = process.env.TCB_ENV;
  const previousNamespace = process.env.SCF_NAMESPACE;
  const previousFormal = process.env.V3_FORMAL_ORDER_RELEASE;
  try {
    delete process.env.TCB_ENV;
    delete process.env.SCF_NAMESPACE;
    let response = await api.main({ action: "ensureV3Member", envId: "zhenyan-test-d2grtc0azb3718b06", userId: "forged" });
    assert.strictEqual(response.code, "TEST_ENVIRONMENT_REQUIRED");
    assert.strictEqual(userReads, 0);
    process.env.TCB_ENV = "zhenyan-test-d2grtc0azb3718b06";
    process.env.SCF_NAMESPACE = "other-environment";
    response = await api.main({ action: "ensureV3Member" });
    assert.strictEqual(response.code, "TEST_ENVIRONMENT_REQUIRED");
    assert.strictEqual(userReads, 0);
    delete process.env.SCF_NAMESPACE;
    response = await api.main({ action: "ensureV3Member", userId: "forged" });
    assert.strictEqual(response.success, true);
    assert.strictEqual(response.data.member.userId, "trusted-user");
    assert.strictEqual(response.data.member.identityLevel, "MEMBER");
    assert.strictEqual((await api.main({ action: "ensureV3Member" })).data.created, false);
    delete process.env.TCB_ENV;
    response = await api.main({ action: "ensureV3Member" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" });
    assert.strictEqual(response.success, true);
    assert.strictEqual(response.data.created, false);
    duplicateUsers = true;
    response = await api.main({ action: "ensureV3Member" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" });
    assert.strictEqual(response.code, "USER_IDENTITY_AMBIGUOUS");
    assert.strictEqual(apiDb.data()[MEMBERS].length, 1);
    duplicateUsers = false;
    const formalEnv = "cloud1-d0gg4j781065160fc";
    const formalContext = { namespace: formalEnv };
    const input = { action: "ensureV3Member", userId: "forged", formal: true, V3_FORMAL_ORDER_RELEASE: "enabled" };
    process.env.TCB_ENV = formalEnv;
    delete process.env.V3_FORMAL_ORDER_RELEASE;
    assert.strictEqual((await api.main(input, formalContext)).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    assert.strictEqual((await api.main(input, { namespace: "wrong" })).code, "TEST_ENVIRONMENT_REQUIRED");
    assert.strictEqual((await api.main(input, formalContext)).code, "V3_MEMBER_INCONSISTENT");
    account = { ...account, _id: "formal-user", isTestData: true };
    assert.strictEqual((await api.main(input, formalContext)).code, "V3_MEMBER_DOMAIN_MISMATCH");
    delete account.isTestData;
    response = await api.main(input, formalContext);
    assert.strictEqual(response.data.created, true);
    assert.strictEqual(response.data.member.userId, "formal-user");
    assert.strictEqual(response.data.member.identityLevel, "MEMBER");
    assert.strictEqual(response.data.member.lifetimePerformanceFen, 0);
    assert.strictEqual(response.data.member.fundDomain, "FORMAL");
    assert.strictEqual(apiDb.data()[INITIAL_IDENTITIES][1].isTestData, false);
    assert.strictEqual((await api.main(input, formalContext)).data.created, false);
    assert.strictEqual((await api.main({ action: "bindWechatPhone" }, formalContext)).code, "PHONE_BINDING_NOT_ENABLED");
  } finally {
    if (previousEnv === undefined) delete process.env.TCB_ENV; else process.env.TCB_ENV = previousEnv;
    if (previousNamespace === undefined) delete process.env.SCF_NAMESPACE; else process.env.SCF_NAMESPACE = previousNamespace;
    if (previousFormal === undefined) delete process.env.V3_FORMAL_ORDER_RELEASE; else process.env.V3_FORMAL_ORDER_RELEASE = previousFormal;
  }
  console.log("V3 member initialization tests passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
