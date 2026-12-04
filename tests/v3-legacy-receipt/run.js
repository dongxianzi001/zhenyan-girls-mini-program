const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const packageRoot = path.resolve(process.argv[2]);
const envId = "cloud1-d0gg4j781065160fc";
const legacyId = "LEGACY_SHIPPED";
const oldDirectory = path.join(packageRoot, "legacy-order-api") + path.sep;
const order = { _id: legacyId, openid: "BUYER", status: "SHIPPED" };
let caller = order.openid;
let transactionOverride = {};
let writes = 0;
let performanceCalls = 0;
let rewardCalls = 0;

function collection(name, transactional = false) {
  assert.equal(name, "orders");
  return {
    where(filter) {
      return { limit: () => ({ get: async () => ({ data: filter._id === order._id
        ? [{ ...order, ...(transactional ? transactionOverride : {}) }] : [] }) }) };
    },
    doc(id) {
      assert.equal(id, legacyId);
      assert.equal(transactional, true);
      return { update: async ({ data }) => { writes += 1; Object.assign(order, data); return { stats: { updated: 1 } }; } };
    }
  };
}

const db = {
  collection,
  command: { set: (value) => value },
  serverDate: () => new Date(),
  runTransaction: async (work) => ({ result: await work({ collection: (name) => collection(name, true) }) })
};
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: caller }) };
const originalLoad = Module._load;
Module._load = function (name, parent, main) {
  if (name === "wx-server-sdk") return cloud;
  if (parent?.filename.startsWith(oldDirectory)) {
    if (name === "./_shared/reward-rule-version") return { getRewardRules: async () => ({}), resolveRewardRuleVersion: () => "LEGACY_RULE" };
    if (name === "./_shared/performance") return { getQualificationRules: async () => ({}), recordPerformanceIfNeeded: async () => { performanceCalls += 1; } };
    if (name === "./_shared/order-reward-processing") return {
      normalizeRewardProcessing: (_, defaults) => defaults,
      processOrderRewards: async () => { rewardCalls += 1; return { rewards: { created: [], existing: [] } }; }
    };
  }
  return originalLoad.call(this, name, parent, main);
};

async function test() {
  process.env.TCB_ENV = envId;
  process.env.SCF_NAMESPACE = envId;
  process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
  const api = require(path.join(packageRoot, "index.js"));
  const legacy = require(path.join(oldDirectory, "index.js"));
  const invoke = (action) => api.main({ action, orderId: legacyId }, { namespace: envId });

  delete process.env.V3_LEGACY_SHIPPED_ORDER_IDS;
  assert.equal((await invoke("getOrderDetail")).data.order.legacyReceiptAvailable, undefined);
  assert.equal((await invoke("confirmReceipt")).code, "HISTORICAL_ORDER_READ_ONLY");
  process.env.V3_LEGACY_SHIPPED_ORDER_IDS = legacyId;
  assert.equal((await invoke("getOrderDetail")).data.order.legacyReceiptAvailable, true);
  assert.equal((await legacy.main({ action: "createOrder" })).code, "INVALID_REQUEST");
  caller = "OTHER_BUYER";
  assert.equal((await invoke("confirmReceipt")).code, "ORDER_FORBIDDEN");
  caller = order.openid;
  order.isTestData = true;
  assert.equal((await invoke("confirmReceipt")).code, "HISTORICAL_ORDER_READ_ONLY");
  delete order.isTestData;
  transactionOverride = { economicDomain: "V3", fundDomain: "FORMAL", isTestData: false };
  assert.equal((await invoke("confirmReceipt")).code, "HISTORICAL_ORDER_READ_ONLY");
  assert.deepEqual([writes, performanceCalls, rewardCalls], [0, 0, 0]);
  transactionOverride = {};
  assert.equal((await invoke("confirmReceipt")).data.receiptCompleted, true);
  assert.equal(order.status, "RECEIVED");
  assert.equal((await invoke("getOrderDetail")).data.order.legacyReceiptAvailable, undefined);
  assert.equal((await invoke("confirmReceipt")).code, "HISTORICAL_ORDER_READ_ONLY");
  assert.deepEqual([writes, performanceCalls, rewardCalls], [1, 1, 1]);
  console.log("Legacy receipt package passed original owner, allowlist, domain, atomic guard and duplicate handling");
}

const quiet = console.log;
console.log = (...args) => { if (!String(args[0]).startsWith("[order-")) quiet(...args); };
test().catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => { Module._load = originalLoad; console.log = quiet; });
