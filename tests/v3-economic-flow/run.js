const assert = require("assert");
const Module = require("module");
const { autoReceiveV3Order } = require("../../cloudfunctions/shared/v3-auto-receipt");
const { createSimulatedDirectReward } = require("../../cloudfunctions/shared/v3-simulated-direct");
const { recordV3LifetimePerformance } = require("../../cloudfunctions/shared/v3-lifetime-performance");
const { runV3EconomicWorker } = require("../../cloudfunctions/shared/v3-economic-worker");
const shipped = new Date("2026-10-19T10:00:00Z");
const received = new Date("2026-10-26T10:00:00Z");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
let state = {
  orders: [{ _id: "order", economicDomain: "V3", businessBaseline: "V3-BUSINESS-BASELINE-20261031-REV2", status: "SHIPPED", buyerMemberId: "V3_MEMBER:buyer", buyerUserId: "buyer", shippedAt: shipped, paidAt: shipped, paymentReview: { status: "CONFIRMED" }, goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0, packageCode: "MASK", rewardConfigSnapshot: { directEligible: true }, performanceConfigSnapshot: { agentUpgradeEligible: true, teamPerformanceEligible: true, directRecruitEligible: false }, items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }] }],
  v3EconomicMembers: ["buyer", "parent"].map((id) => ({ _id: `V3_MEMBER:${id}`, userId: id, domain: "V3", lifetimePerformanceFen: 0 })),
  v3InitialMemberIdentities: ["buyer", "parent"].map((id) => ({ _id: `INITIAL_MEMBER:${id}`, memberId: `V3_MEMBER:${id}`, userId: id, domain: "V3", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: shipped, effectiveAt: shipped })),
  v3ReferralCandidates: [{ _id: "V3_CANDIDATE:V3_MEMBER:buyer", domain: "V3", memberId: "V3_MEMBER:buyer", referrerMemberId: "V3_MEMBER:parent", createdAt: shipped, updatedAt: shipped }],
  v3ReferralRelations: [], v3EconomicEvents: [], v3EconomicTasks: [], v3ReceiptMonths: [], v3ReceiptWeeks: [], v3LifetimePerformanceSources: [], v3LifetimeContributions: [], v3DirectRecruitQualifications: [], v3SimulatedDirectSources: [], v3SimulatedDirectRewards: [], v3SimulatedNationalSales: [], wallets: [{ _id: "historical", availableFen: 100 }]
};
const originalState = structuredClone(state);
let failNextLifetime = false;
let failNextTaskErrorUpdate = false;
let failNextDoneUpdate = false;
const db = { serverDate: () => received, async runTransaction(fn) {
  const copy = structuredClone(state);
  const tx = { collection(name) { return {
    where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: (copy[name] || []).filter((row) => row._id === _id) }) }) }),
    doc: (id) => ({ update: async ({ data }) => { const row = copy[name].find((item) => item._id === id); for (const [key, value] of Object.entries(data)) row[key] = value && value.op === "inc" ? (row[key] || 0) + value.value : value; } }),
    add: async ({ data }) => { if (name === "v3LifetimePerformanceSources" && failNextLifetime) { failNextLifetime = false; throw new Error("temporary write failure"); } if (copy[name].some((row) => row._id === data._id)) throw new Error("duplicate key"); copy[name].push(data); }
  }; } };
  const result = await fn(tx); state = copy; return { result };
} };
function addWorkerQueries() {
  db.command = {
    lte: (value) => ({ op: "lte", value }),
    gt: (value) => ({ op: "gt", value, and(upper) { return { op: "range", lower: value, upper: upper.value }; } }),
    or: (...queries) => ({ or: queries }),
    inc: (value) => ({ op: "inc", value })
  };
  db.collection = (name) => {
    let criteria = {};
    let offset = 0;
    let limit = 20;
    const sortKeys = [];
    const matchFields = (row, fields) => Object.entries(fields).every(([key, value]) => {
      if (value?.op === "lte") return row[key] <= value.value;
      if (value?.op === "gt") return row[key] > value.value;
      if (value?.op === "range") return row[key] > value.lower && row[key] <= value.upper;
      if (value instanceof Date) return row[key] instanceof Date && row[key].getTime() === value.getTime();
      return row[key] === value;
    });
    const match = (row) => criteria.or ? criteria.or.some((fields) => matchFields(row, fields)) : matchFields(row, criteria);
    const query = { where(value) { criteria = value; return query; }, orderBy(key, direction) { sortKeys.push([key, direction]); return query; }, skip(value) { offset = value; return query; }, limit(value) { limit = value; return query; },
      async get() { const rows = (state[name] || []).filter(match).sort((a, b) => { for (const [key, direction] of sortKeys) { if (a[key] < b[key]) return direction === "desc" ? 1 : -1; if (a[key] > b[key]) return direction === "desc" ? -1 : 1; } return 0; }); return { data: rows.slice(offset, offset + limit) }; },
      async update({ data }) { if (name === "v3EconomicTasks" && criteria.kind === "LIFETIME" && data.status === "DONE" && failNextDoneUpdate) { failNextDoneUpdate = false; return { stats: { updated: 0 } }; } if (name === "v3EconomicTasks" && criteria.kind === "LIFETIME" && data.lastErrorCode && failNextTaskErrorUpdate) { failNextTaskErrorUpdate = false; throw Object.assign(new Error("temporary audit failure"), { code: "AUDIT_WRITE_FAILED" }); } let updated = 0; for (const row of state[name] || []) if (match(row)) { for (const [key, value] of Object.entries(data)) row[key] = value && value.op === "inc" ? (row[key] || 0) + value.value : value; updated += 1; } return { stats: { updated } }; } };
    return query;
  };
}
async function main() {
  const receipt = await autoReceiveV3Order({ runtimeContext: context, db, orderId: "order", now: received });
  assert.strictEqual(receipt.received, true);
  const params = { db, eventId: receipt.eventId, runtimeContext: context };
  assert.strictEqual((await recordV3LifetimePerformance(params)).ancestorCount, 1);
  assert.strictEqual((await createSimulatedDirectReward(params)).amountFen, 9000);
  assert.strictEqual(state.v3EconomicMembers[0].lifetimePerformanceFen, 0);
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  assert.strictEqual(state.v3ReferralRelations.length, 1);
  assert.strictEqual(state.v3SimulatedDirectRewards[0].fundDomain, "TEST_SIMULATION");
  assert.strictEqual(state.v3SimulatedDirectRewards[0].status, "PENDING_WEEKLY_SETTLEMENT");
  assert.strictEqual((await recordV3LifetimePerformance(params)).created, false);
  assert.strictEqual((await createSimulatedDirectReward(params)).created, false);
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 100 }]);
  state = structuredClone(originalState);
  state.orders[0].openid = "buyer-openid";
  state.v3SimulatedMarketSources = []; state.v3SimulatedTeamRewards = [];
  const earlyAt = new Date(shipped.getTime() + 3600000);
  await autoReceiveV3Order({ db, orderId: "order", now: earlyAt, runtimeContext: context,
    actor: { type: "MEMBER", id: "buyer-openid" } });
  addWorkerQueries();
  const earlyFlow = await runV3EconomicWorker({ db, runtimeContext: context, now: earlyAt, clock: () => 0 });
  assert.strictEqual(earlyFlow.tasks.processed, 4);
  assert.strictEqual(earlyFlow.tasks.failed, 1);
  assert.strictEqual(state.v3EconomicTasks.find((task) => task.kind === "MARKET_SIMULATION").lastErrorCode, "V3_GRADE_CONTROL_NOT_READY");
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  assert.strictEqual(state.v3SimulatedDirectRewards[0].fundDomain, "TEST_SIMULATION");
  assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 100 }]);
  for (const eligible of [false, true]) {
    state = structuredClone(originalState);
    const reward = { directEligible: eligible };
    const performance = { agentUpgradeEligible: eligible, teamPerformanceEligible: false, directRecruitEligible: eligible };
    Object.assign(state.orders[0], { packageCode: "NEW_PACKAGE", packagePolicyVersion: "V3_CONFIGURED_PACKAGE_1",
      rewardConfigSnapshot: { ...reward }, performanceConfigSnapshot: { ...performance },
      items: [{ productId: "p", productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000,
        rewardConfigSnapshot: { ...reward }, performanceConfigSnapshot: { ...performance } }] });
    state.v3SimulatedMarketSources = []; state.v3SimulatedTeamRewards = [];
    addWorkerQueries();
    const flow = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
    assert.strictEqual(flow.receipts.processed, 1);
    assert.strictEqual(flow.tasks.processed, 5);
    assert.strictEqual(flow.tasks.failed, 0);
    assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, eligible ? 45000 : 0);
    assert.strictEqual(state.v3SimulatedDirectRewards.length, eligible ? 1 : 0);
    assert.strictEqual(state.v3DirectRecruitQualifications.length, eligible ? 1 : 0);
    assert.strictEqual(state.v3SimulatedNationalSales[0].amountFen, 45000);
    assert.strictEqual(state.v3SimulatedMarketSources[0].recipients.length, 0);
    assert.strictEqual((await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 })).tasks.processed, 0);
    assert.strictEqual(state.v3SimulatedNationalSales.length, 1);
    assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 100 }]);
  }
  state = structuredClone(originalState);
  state.v3EconomicTasks = Array.from({ length: 100 }, (_, index) => ({ _id: `invalid-${String(index).padStart(3, "0")}`, domain: "V3", status: "PENDING", kind: "UNKNOWN", eventId: `missing-${index}`, attempts: 0, createdAt: shipped }));
  addWorkerQueries();
  const congested = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(congested.tasks.failed, 100);
  const drained = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(drained.tasks.processed, 4);
  assert.strictEqual(state.v3EconomicTasks.filter((task) => task.status === "DONE").length, 4);
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 100 }]);
  state = structuredClone(originalState);
  Object.assign(state.orders[0], { goodsAmountFen: 90000, payAmountFen: 90000, items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 2, subtotalFen: 90000 }] });
  addWorkerQueries();
  const multiple = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(multiple.tasks.processed, 4);
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 90000);
  assert.strictEqual(state.v3SimulatedDirectRewards[0].amountFen, 18000);
  assert.strictEqual(state.v3SimulatedNationalSales[0].amountFen, 90000);
  assert.strictEqual(state.v3DirectRecruitQualifications.length, 0);
  assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 100 }]);
  state = structuredClone(originalState);
  Object.assign(state.orders[0], { packageCode: "PRINCIPAL", goodsAmountFen: 995000, payAmountFen: 995000,
    performanceConfigSnapshot: { agentUpgradeEligible: true, teamPerformanceEligible: true, directRecruitEligible: true },
    items: [{ productType: "PACKAGE", priceFen: 995000, quantity: 1, subtotalFen: 995000 }] });
  addWorkerQueries();
  const recruitFlow = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(recruitFlow.tasks.processed, 4);
  assert.strictEqual(state.v3DirectRecruitQualifications.length, 1);
  assert.strictEqual(state.v3DirectRecruitQualifications[0].memberId, "V3_MEMBER:buyer");
  assert.strictEqual(state.v3DirectRecruitQualifications[0].referrerMemberId, "V3_MEMBER:parent");
  await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(state.v3DirectRecruitQualifications.length, 1);
  assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 100 }]);
  state = structuredClone(originalState);
  db.command = {};
  let allowed = false;
  const cloud = { init() {}, database: () => db };
  const adminIdentity = { isAdmin: async () => ({ isAdmin: allowed, identity: { uid: "test-admin" } }) };
  const originalRequire = Module.prototype.require;
  let api;
  try {
    Module.prototype.require = function (name) { if (name === "wx-server-sdk") return cloud; if (name === "./adminIdentity") return adminIdentity; return originalRequire.apply(this, arguments); };
    api = require("../../cloudfunctions/adminOrderApi/index.js");
  } finally { Module.prototype.require = originalRequire; }
  const action = { action: "processV3DueReceipt", orderId: "order", now: "2099-01-01T00:00:00Z" };
  assert.strictEqual((await api.main(action, context)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual(state.orders[0].status, "SHIPPED");
  allowed = true;
  assert.strictEqual((await api.main(action, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  state.orders[0].shippedAt = new Date(Date.now() + 3600000);
  let response = await api.main(action, context);
  assert.strictEqual(response.data.receipt.reason, "NOT_DUE");
  assert.strictEqual(state.orders[0].status, "SHIPPED");
  state = structuredClone(originalState);
  failNextLifetime = true;
  response = await api.main(action, context);
  assert.strictEqual(response.success, true);
  assert.strictEqual(response.data.receipt.received, true);
  assert.strictEqual(response.data.processing.lifetime.success, false);
  assert.strictEqual(response.data.processing.directSimulation.success, true);
  assert.strictEqual(response.data.processing.nationalSimulation.success, true);
  assert.strictEqual(response.data.economicProcessingComplete, false);
  assert.strictEqual(state.v3EconomicTasks.find((task) => task.kind === "DIRECT_SIMULATION").status, "DONE");
  assert.strictEqual(state.v3EconomicTasks.find((task) => task.kind === "LIFETIME").status, "PENDING");
  assert.strictEqual(state.v3EconomicTasks.find((task) => task.kind === "MARKET_SIMULATION").status, "PENDING");
  assert.strictEqual(state.v3EconomicEvents[0].operatorId, "test-admin");
  assert.strictEqual(state.v3EconomicEvents[0].receiptTrigger, "ADMIN_RETRY");
  response = await api.main(action, context);
  assert.strictEqual(response.data.receipt.reason, "ALREADY_RECEIVED");
  assert.strictEqual(response.data.processing.lifetime.success, true);
  assert.strictEqual(state.v3EconomicTasks.find((task) => task.kind === "LIFETIME").status, "DONE");
  assert.strictEqual(response.data.economicProcessingComplete, false);
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  assert.strictEqual(state.v3SimulatedDirectRewards.length, 1);
  assert.strictEqual(state.v3SimulatedNationalSales.length, 1);
  assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 100 }]);
  state = structuredClone(originalState);
  addWorkerQueries();
  const worker = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(worker.receipts.processed, 1);
  assert.strictEqual(worker.tasks.processed, 4);
  assert.strictEqual(state.v3EconomicTasks.filter((task) => task.status === "DONE").length, 4);
  assert.strictEqual(state.v3SimulatedDirectRewards[0].amountFen, 9000);
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  assert.strictEqual(state.v3SimulatedNationalSales[0].amountFen, 45000);
  const again = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(again.receipts.processed, 0);
  assert.strictEqual(again.tasks.processed, 0);
  assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 100 }]);
  for (const kind of ["LIFETIME", "DIRECT_SIMULATION"]) {
    const task = state.v3EconomicTasks.find((item) => item.kind === kind);
    task.status = "PENDING"; task.attempts = 0;
  }
  const parentProof = state.v3InitialMemberIdentities.find((item) => item.memberId === "V3_MEMBER:parent");
  parentProof.effectiveAt = new Date(received.getTime() + 1);
  const invalidIdentity = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(invalidIdentity.errorCodes.V3_L_MEMBER_INVALID, 1);
  assert.strictEqual(invalidIdentity.errorCodes.V3_DIRECT_BENEFICIARY_INVALID, 1);
  for (const kind of ["LIFETIME", "DIRECT_SIMULATION"]) {
    assert.strictEqual(state.v3EconomicTasks.find((item) => item.kind === kind).status, "PENDING");
  }
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  assert.strictEqual(state.v3SimulatedDirectRewards.length, 1);
  assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 100 }]);
  state = structuredClone(originalState);
  addWorkerQueries(); failNextDoneUpdate = true;
  const failedUpdate = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(failedUpdate.errorCodes.V3_TASK_UPDATE_FAILED, 1);
  assert.strictEqual(state.v3EconomicTasks.find((task) => task.kind === "LIFETIME").status, "PENDING");
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  const retriedUpdate = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(retriedUpdate.tasks.processed, 1);
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  state = structuredClone(originalState);
  addWorkerQueries();
  failNextLifetime = true;
  const partial = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(partial.tasks.failed, 2);
  assert.strictEqual(state.v3EconomicTasks.filter((task) => task.status === "PENDING").length, 2);
  assert.strictEqual(state.v3EconomicTasks.find((task) => task.kind === "MARKET_SIMULATION").lastErrorCode, "V3_GRADE_CONTROL_NOT_READY");
  const retry = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(retry.tasks.processed, 1);
  assert.strictEqual(state.v3EconomicTasks.filter((task) => task.status === "DONE").length, 4);
  assert.strictEqual(state.v3SimulatedDirectRewards.length, 1);
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  state = structuredClone(originalState);
  addWorkerQueries();
  failNextLifetime = true;
  failNextTaskErrorUpdate = true;
  const auditFailure = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(auditFailure.tasks.failed, 2);
  assert.strictEqual(auditFailure.tasks.processed, 3);
  assert.strictEqual(auditFailure.errorCodes.AUDIT_WRITE_FAILED, 1);
  assert.strictEqual(state.v3EconomicTasks.filter((task) => task.status === "PENDING").length, 2);
  const auditRetry = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(auditRetry.tasks.processed, 1);
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 45000);
  state = structuredClone(originalState);
  addWorkerQueries();
  let workerApi;
  try {
    Module.prototype.require = function (name) { if (name === "wx-server-sdk") return cloud; return originalRequire.apply(this, arguments); };
    workerApi = require("../../cloudfunctions/v3EconomyWorker/index.js");
  } finally { Module.prototype.require = originalRequire; }
  const oldTrigger = process.env.TRIGGER_SRC;
  try {
    delete process.env.TRIGGER_SRC;
    let result = await workerApi.main({ Type: "Timer", now: "2099-01-01" }, context);
    assert.strictEqual(result.code, "TIMER_SOURCE_UNVERIFIED");
    assert.strictEqual(state.orders[0].status, "SHIPPED");
    process.env.TRIGGER_SRC = "timer";
    result = await workerApi.main({}, { namespace: "other" });
    assert.strictEqual(result.code, "TEST_ENVIRONMENT_REQUIRED");
    state.orders[0].shippedAt = new Date(Date.now() + 3600000);
    result = await workerApi.main({ now: "2099-01-01" }, context);
    assert.strictEqual(result.code, "TIMER_SOURCE_UNVERIFIED");
    assert.strictEqual(state.orders[0].status, "SHIPPED");
    state = structuredClone(originalState);
    result = await workerApi.main({}, context);
    assert.strictEqual(result.code, "TIMER_SOURCE_UNVERIFIED");
    assert.strictEqual(state.orders[0].status, "SHIPPED");
    assert.strictEqual(state.v3EconomicTasks.length, 0);
  } finally {
    if (oldTrigger === undefined) delete process.env.TRIGGER_SRC; else process.env.TRIGGER_SRC = oldTrigger;
  }
  state = structuredClone(originalState);
  const template = state.orders[0];
  state.orders = Array.from({ length: 25 }, (_, index) => ({ ...structuredClone(template), _id: `bulk-${index}` }));
  state.orders[0].paymentReview.status = "PENDING";
  addWorkerQueries();
  const bulk = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(bulk.receipts.failed, 1);
  assert.strictEqual(bulk.receipts.processed, 24);
  assert.ok(bulk.tasks.processed < 96);
  const bulkRetry = await runV3EconomicWorker({ db, runtimeContext: context, now: received, clock: () => 0 });
  assert.strictEqual(bulk.tasks.processed + bulkRetry.tasks.processed, 96);
  assert.strictEqual(state.v3EconomicTasks.filter((task) => task.kind === "MARKET_SIMULATION" && task.status === "PENDING").length, 24);
  assert.strictEqual(state.orders.filter((order) => order.status === "SHIPPED").length, 1);
  assert.strictEqual(state.v3SimulatedDirectRewards.length, 24);
  assert.strictEqual(state.v3EconomicMembers[1].lifetimePerformanceFen, 24 * 45000);
  assert.deepStrictEqual(state.wallets, [{ _id: "historical", availableFen: 100 }]);
  console.log("V3 economic receipt-to-simulation integration tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
