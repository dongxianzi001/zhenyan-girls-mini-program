const assert = require("node:assert/strict");
const Module = require("node:module");

const testEnv = "zhenyan-test-d2grtc0azb3718b06";
const prodEnv = "cloud1-d0gg4j781065160fc";
const rows = new Map();
let openid = "experience-member-a";
let duplicateOnFirstWrite = true;

const db = {
  collection(name) {
    assert.equal(name, "v3ExperienceSettlements");
    return {
      where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: rows.has(_id) ? [rows.get(_id)] : [] }) }) }),
      doc: (id) => ({ update: async ({ data }) => rows.set(id, { _id: id, ...data }) }),
      add: async ({ data }) => {
        rows.set(data._id, data);
        if (duplicateOnFirstWrite) {
          duplicateOnFirstWrite = false;
          throw new Error("E11000 duplicate key");
        }
      }
    };
  },
  runTransaction: async (handler) => ({ result: await handler(db) })
};

const originalLoad = Module._load;
let api;
try {
  Module._load = function (request, parent, isMain) {
    if (request === "wx-server-sdk") return { init() {}, database: () => db, getWXContext: () => ({ OPENID: openid }) };
    return originalLoad.call(this, request, parent, isMain);
  };
  api = require("../../cloudfunctions/v3ExperienceSettlementApi");
} finally {
  Module._load = originalLoad;
}

async function main() {
  process.env.TCB_ENV = testEnv;
  process.env.SCF_NAMESPACE = testEnv;
  const call = (action, params = {}) => api.main({ action, ...params }, { namespace: testEnv });
  assert.equal((await api.main({ action: "getWallet" }, { namespace: prodEnv })).code, "TEST_ENVIRONMENT_REQUIRED");
  const initial = (await call("getWallet")).data;
  assert.equal(initial.wallet.availableBalanceFen, 20000);
  assert.equal(initial.records.length, 1);
  assert.equal(rows.size, 0);
  const clientRequestId = "experience_1";
  assert.equal((await call("apply", { amountFen: 9999, clientRequestId })).code, "EXPERIENCE_APPLY_INVALID");
  const submission = { amountFen: 10000, clientRequestId, accountInfo: { bankCardNo: "should-not-be-stored" } };
  assert.equal((await call("apply", submission)).data.status, "PENDING");
  assert.equal((await call("apply", submission)).data.status, "PENDING");
  assert.equal((await call("apply", { ...submission, amountFen: 10001 })).code, "EXPERIENCE_REQUEST_CONFLICT");
  assert.equal((await call("apply", { amountFen: 10001, clientRequestId: "experience_2" })).code, "EXPERIENCE_BALANCE_INSUFFICIENT");

  const saved = (await call("getWallet", { clientRequestId })).data;
  assert.equal(saved.wallet.availableBalanceFen, 10000);
  assert.equal(saved.wallet.frozenBalanceFen, 10000);
  assert.equal(saved.withdrawals.length, 1);
  assert.equal(saved.pendingRewardFen, 0);
  assert.equal(saved.records.find((row) => row.recordType === "WITHDRAW_FREEZE").withdrawRequestId, saved.withdrawals[0]._id);
  assert.equal(saved.recoveredRequest.status, "PENDING");
  assert.equal(saved.fundDomain, "TEST_SIMULATION");
  assert.equal(saved.isTestData, true);
  assert.doesNotMatch(JSON.stringify([...rows.values()]), /should-not-be-stored/);

  openid = "experience-member-b";
  const other = (await call("getWallet", { clientRequestId, walletId: saved.wallet._id })).data;
  assert.equal(other.wallet.availableBalanceFen, 20000);
  assert.equal(other.withdrawals.length, 0);
  assert.equal(other.recoveredRequest, undefined);
  openid = "";
  assert.equal((await call("getWallet", { openid: "experience-member-a" })).code, "WECHAT_IDENTITY_NOT_AVAILABLE");
  console.log("Experience settlement: TEST guard, identity, amount, race retry, idempotency, freeze and recovery passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
