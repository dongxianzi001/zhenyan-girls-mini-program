const assert = require("node:assert/strict");
const Module = require("node:module");

const namespace = "cloud1-d0gg4j781065160fc";
const week = "2026-11-04";
const formal = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const run = { ...formal, _id: `V3_FORMAL_DIRECT_WEEK:${week}`, settlementDate: week,
  status: "SETTLEMENT_COMPLETE", receiptCount: 25, itemCount: 2, totalFen: 1000,
  snapshotVerified: true, postedNextIndex: 1, postedTotalFen: 400, walletPostingStatus: "PENDING" };
function source(orderId, complete = false) {
  const eventId = `ORDER_RECEIVED:${orderId}`;
  return { ...formal, _id: `V3_FORMAL_TEAM_SOURCE:${eventId}`, week, orderId, eventId,
    recipients: [{ memberId: "private-member", amountFen: 300 }],
    walletPostingStatus: complete ? "COMPLETE" : "PENDING", ...(complete ? { postedTotalFen: 300 } : {}) };
}
const posted = source("order-00", true);
const data = {
  v3FormalSettlementRuns: [run],
  v3FormalTeamSources: [posted, ...Array.from({ length: 20 }, (_, index) => source(`order-${index + 10}`)),
    { ...source("simulation"), fundDomain: "TEST_SIMULATION", isTestData: true }]
};
let reads = 0;
let isAdmin = false;
const db = { command: {}, collection(name) {
  reads++;
  assert(Object.hasOwn(data, name), name);
  return { where(criteria) {
    let offset = 0;
    let limit = Infinity;
    const matching = data[name].filter((row) => Object.entries(criteria).every(([key, value]) => row[key] === value));
    return { async count() { return { total: matching.length }; }, orderBy() { return this; },
      skip(value) { offset = value; return this; }, limit(value) { limit = value; return this; },
      async get() { return { data: matching.slice(offset, offset + limit) }; } };
  } };
} };
const original = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db };
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin }) };
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminRewardApi/index.js");
} finally { Module.prototype.require = original; }

async function main() {
  process.env.TCB_ENV = namespace;
  delete process.env.SCF_NAMESPACE;
  delete process.env.V3_FORMAL_WALLET_RELEASE;
  delete process.env.V3_FORMAL_NATIONAL_PREVIEW;
  delete process.env.V3_FORMAL_ADMIN_RELEASE;
  process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
  const event = { action: "getFormalWeeklySettlement", settlementDate: week, V3_FORMAL_ADMIN_RELEASE: "enabled" };
  const call = (options = {}) => api.main({ ...event, ...options }, { namespace });
  assert.equal((await call()).code, "TEST_ENVIRONMENT_REQUIRED");
  process.env.V3_FORMAL_ADMIN_RELEASE = "enabled";
  assert.equal((await call()).code, "ADMIN_FORBIDDEN");
  isAdmin = true;
  assert.equal((await call({ settlementDate: "2026-11-03" })).code, "INVALID_REQUEST");
  assert.equal((await call({ action: "processV3SimulatedWeek" })).code, "INVALID_REQUEST");
  assert.equal(reads, 0);
  const before = structuredClone(data);
  const result = (await call()).data;
  assert.equal(result.formalWeekly, true);
  assert.equal(result.cutoffAt, "2026-11-03T14:00:00.000Z");
  assert.equal(result.direct.totalFen, 1000);
  assert.equal(result.direct.postedTotalFen, 400);
  assert.equal(result.team.total, 21);
  assert.equal(result.team.rows.length, 20);
  assert.equal(result.team.rows[0].postedTotalFen, 300);
  assert.equal(result.team.rows[1].postedTotalFen, null);
  assert(!JSON.stringify(result).includes("private-member"));
  assert.equal((await call({ page: 2 })).data.team.rows.length, 1);
  assert.deepEqual(data, before);
  assert.equal((await call({ settlementDate: "2026-11-11" })).data.direct, null);
  posted.postedTotalFen = 299;
  assert.equal((await call()).code, "FORMAL_WEEK_INCONSISTENT");
  posted.postedTotalFen = 300;
  run.walletPostingStatus = "COMPLETE";
  assert.equal((await call()).code, "FORMAL_WEEK_INCONSISTENT");
  Object.assign(run, { status: "PREPARING", snapshotVerified: false });
  assert.equal((await call()).data.direct.postedTotalFen, null);
  console.log("Formal weekly settlement admin read-only query passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
