const assert = require("assert"), Module = require("module");
let snapshot = { settlementDate: "2026-10-28", eventCount: 1, directCount: 1, directTotalFen: 9000, teamCount: 1, teamTotalFen: 2250,
  fundDomain: "TEST_SIMULATION", isTestData: true, status: "PREVIEW_ONLY", snapshotDigest: "a".repeat(64), fenceRevision: 1,
  fenceClosedAt: new Date("2026-10-27T14:00:00.001Z"), fenceStartedAt: new Date("2026-10-20T14:00:00Z"), items: [
    { rewardId: "direct", type: "DIRECT", eventId: "event", orderId: "order", beneficiaryMemberId: "member", level: null, amountFen: 9000, ruleVersion: "v1", evidenceHash: "b".repeat(64) },
    { rewardId: "team", type: "TEAM", eventId: "event", orderId: "order", beneficiaryMemberId: "member", level: "CITY", amountFen: 2250, ruleVersion: "v1", evidenceHash: "b".repeat(64) }
  ] };
const original = Module.prototype.require; let verify, itemHash;
try {
  Module.prototype.require = function (name) {
    if (name === "./v3-weekly-source-scan") return { scanSimulatedWeek: async () => structuredClone(snapshot) };
    return original.apply(this, arguments);
  };
  itemHash = require("../../cloudfunctions/shared/v3-weekly-snapshot-stage").itemHash;
  verify = require("../../cloudfunctions/shared/v3-weekly-snapshot-verify").verifySimulatedWeek;
} finally { Module.prototype.require = original; }
function database() {
  const runId = "V3_SIM_WEEK:2026-10-28";
  let active = 0, maxActive = 0;
  const state = { v3SimulatedWeeklyRuns: [{ _id: runId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
    settlementDate: snapshot.settlementDate, status: "PREPARING", snapshotVerified: false, snapshotDigest: snapshot.snapshotDigest,
    itemCount: snapshot.items.length, eventCount: snapshot.eventCount, directCount: snapshot.directCount, teamCount: snapshot.teamCount,
    directTotalFen: snapshot.directTotalFen, teamTotalFen: snapshot.teamTotalFen }],
    v3SimulatedWeeklyItems: snapshot.items.map((item, index) => ({ ...item, _id: `V3_SIM_WEEK_ITEM:2026-10-28:${index}`,
      domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, runId, index, status: "PREPARING", itemHash: itemHash(item, snapshot.snapshotDigest) })),
    v3ReceiptWeeks: [{ _id: "V3_RECEIPT_WEEK:2026-10-28", domain: "V3", week: "2026-10-28", status: "CLOSED", revision: 1, boundaryCount: 0, closedAt: snapshot.fenceClosedAt }],
    v3WeeklySettlementControl: [{ _id: "V3_WEEK_CONTROL", domain: "V3", receiptWritersFenced: true, previousInstancesDrained: true, fenceStartedAt: snapshot.fenceStartedAt }],
    wallets: [{ _id: "old", amount: 123 }] };
  const collection = (data, name) => ({ where: ({ _id }) => ({ limit: () => ({ get: async () => {
    active++; maxActive = Math.max(maxActive, active);
    try { await new Promise((resolve) => setImmediate(resolve)); return { data: data[name].filter((row) => row._id === _id) }; }
    finally { active--; }
  } }) }),
    doc: (_id) => ({ update: async ({ data: update }) => Object.assign(data[name].find((row) => row._id === _id), update) }) });
  return { state, maxActive: () => maxActive, serverDate: () => new Date("2026-10-28T00:00:00Z"), collection: (name) => collection(state, name),
    async runTransaction(fn) { const copy = structuredClone(state); const result = await fn({ collection: (name) => collection(copy, name) });
      Object.keys(copy).forEach((key) => { state[key] = copy[key]; }); return { result }; } };
}
async function main() {
  const db = database(), args = { db, settlementDate: "2026-10-28", now: new Date("2026-10-27T16:00:00Z"), runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" } };
  await assert.rejects(verify({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(verify({ ...args, now: new Date("2026-10-27T15:59:59.999Z") }), { code: "V3_WEEK_NOT_SETTLEMENT_DAY" });
  db.state.v3SimulatedWeeklyItems[0].amountFen++;
  await assert.rejects(verify(args), { code: "V3_WEEK_STAGE_CONFLICT" }); db.state.v3SimulatedWeeklyItems[0].amountFen--;
  db.state.v3ReceiptWeeks[0].revision++;
  await assert.rejects(verify(args), { code: "V3_WEEK_RECEIPTS_NOT_FENCED" }); db.state.v3ReceiptWeeks[0].revision--;
  db.state.v3WeeklySettlementControl[0].previousInstancesDrained = false;
  await assert.rejects(verify(args), { code: "V3_WEEK_CONTROL_NOT_READY" }); db.state.v3WeeklySettlementControl[0].previousInstancesDrained = true;
  assert.strictEqual((await verify(args)).verified, true);
  assert.ok(db.maxActive() >= 2 && db.maxActive() <= 8);
  assert.strictEqual(db.state.v3SimulatedWeeklyRuns[0].status, "VERIFIED");
  assert.strictEqual(db.state.v3SimulatedWeeklyRuns[0].itemHashes.length, 2);
  assert.strictEqual(db.state.v3SimulatedWeeklyRuns[0].nextIndex, 0);
  assert.strictEqual((await verify(args)).reason, "ALREADY_VERIFIED");
  assert.deepStrictEqual(db.state.wallets, [{ _id: "old", amount: 123 }]);
  snapshot.snapshotDigest = "b".repeat(64);
  await assert.rejects(verify(args), { code: "V3_WEEK_STAGE_CONFLICT" });
  snapshot.snapshotDigest = "a".repeat(64);
  snapshot.items = Array.from({ length: 17 }, (_, index) => ({ ...snapshot.items[0], rewardId: `direct-${index}` }));
  snapshot.directCount = 17; snapshot.teamCount = 0; snapshot.directTotalFen = 17 * 9000; snapshot.teamTotalFen = 0;
  const many = database();
  many.state.v3SimulatedWeeklyItems[16].amountFen++;
  await assert.rejects(verify({ ...args, db: many }), { code: "V3_WEEK_STAGE_CONFLICT" });
  assert.strictEqual(many.state.v3SimulatedWeeklyRuns[0].status, "PREPARING");
  many.state.v3SimulatedWeeklyItems[16].amountFen--;
  assert.strictEqual((await verify({ ...args, db: many })).verified, true);
  assert.strictEqual(many.maxActive(), 8);
  assert.strictEqual(many.state.v3SimulatedWeeklyRuns[0].itemHashes.length, 17);
  console.log("V3 weekly snapshot verification tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
