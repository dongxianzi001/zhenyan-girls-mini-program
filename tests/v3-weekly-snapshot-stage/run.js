const assert = require("assert");
const Module = require("module");
let snapshot = { settlementDate: "2026-10-28", eventCount: 1, directCount: 1, directTotalFen: 9000, teamCount: 1, teamTotalFen: 2250,
  fenceRevision: 1, fenceClosedAt: new Date("2026-10-27T14:00:00.001Z"),
  fundDomain: "TEST_SIMULATION", isTestData: true, status: "PREVIEW_ONLY", snapshotDigest: "a".repeat(64), items: [
    { rewardId: "direct", type: "DIRECT", eventId: "event", orderId: "order", beneficiaryMemberId: "member", level: null, amountFen: 9000, ruleVersion: "v1", evidenceHash: "b".repeat(64) },
    { rewardId: "team", type: "TEAM", eventId: "event", orderId: "order", beneficiaryMemberId: "member", level: "CITY", amountFen: 2250, ruleVersion: "v1", evidenceHash: "b".repeat(64) }
  ] };
const original = Module.prototype.require;
let stage;
try {
  Module.prototype.require = function (name) {
    if (name === "./v3-weekly-source-scan") return { scanSimulatedWeek: async () => structuredClone(snapshot) };
    return original.apply(this, arguments);
  };
  stage = require("../../cloudfunctions/shared/v3-weekly-snapshot-stage").stageSimulatedWeek;
} finally { Module.prototype.require = original; }
function database() {
  let state = { v3ReceiptWeeks: [{ _id: "V3_RECEIPT_WEEK:2026-10-28", domain: "V3", week: "2026-10-28", status: "CLOSED", boundaryCount: 0,
    revision: 1, closedAt: new Date("2026-10-27T14:00:00.001Z") }], v3SimulatedWeeklyRuns: [], v3SimulatedWeeklyItems: [], wallets: [{ _id: "history", amount: 123 }] };
  let failSecond = false, version = 0;
  return { serverDate: () => new Date("2026-10-28T00:00:00Z"), state: () => structuredClone(state),
    mutate(fn) { fn(state); },
    failSecondItem() { failSecond = true; },
    async runTransaction(callback) {
      const observed = version, copy = structuredClone(state);
      const tx = { collection(name) { return {
        where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: copy[name].filter((row) => row._id === _id) }) }) }),
        add: async ({ data }) => { if (failSecond && name === "v3SimulatedWeeklyItems" && data.index === 1) { failSecond = false; throw new Error("temporary failure"); }
          if (copy[name].some((row) => row._id === data._id)) throw new Error("duplicate key"); copy[name].push(data); },
        doc: (_id) => ({ update: async ({ data }) => Object.assign(copy[name].find((row) => row._id === _id), data) })
      }; } };
      const result = await callback(tx);
      if (observed !== version) throw Object.assign(new Error("TransactionConflict"), { code: "DATABASE_TRANSACTION_CONFLICT" });
      state = copy; version++; return { result };
    } };
}
async function main() {
  const db = database(), args = { db, settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"), runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" } };
  await assert.rejects(stage({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  const savedSnapshot = structuredClone(snapshot);
  snapshot.items = Array.from({ length: 5001 }, () => structuredClone(savedSnapshot.items[0]));
  snapshot.directCount = 5001; snapshot.teamCount = 0;
  await assert.rejects(stage(args), { code: "V3_WEEK_PREVIEW_INVALID" });
  assert.strictEqual(db.state().v3SimulatedWeeklyRuns.length, 0);
  snapshot = structuredClone(savedSnapshot); snapshot.items[0].evidenceHash = "invalid";
  await assert.rejects(stage(args), { code: "V3_WEEK_PREVIEW_INVALID" });
  assert.strictEqual(db.state().v3SimulatedWeeklyRuns.length, 0);
  snapshot = structuredClone(savedSnapshot);
  db.failSecondItem();
  await assert.rejects(stage(args), /temporary failure/);
  assert.strictEqual(db.state().v3SimulatedWeeklyItems.length, 1);
  assert.strictEqual(db.state().v3SimulatedWeeklyRuns[0].snapshotVerified, false);
  assert.strictEqual(db.state().v3SimulatedWeeklyRuns[0].stageNextIndex, 1);
  assert.strictEqual((await stage(args)).stagedComplete, true);
  assert.strictEqual((await stage(args)).status, "PREPARING");
  assert.deepStrictEqual(db.state().wallets, [{ _id: "history", amount: 123 }]);
  assert(db.state().v3SimulatedWeeklyItems.every((row) => row.fundDomain === "TEST_SIMULATION" && row.isTestData === true && row.status === "PREPARING"));
  db.mutate((state) => { delete state.v3SimulatedWeeklyRuns[0].stageNextIndex; });
  snapshot.items[0].amountFen++;
  await assert.rejects(stage(args), { code: "V3_WEEK_STAGE_CONFLICT" });
  snapshot.items[0].amountFen--;
  snapshot.snapshotDigest = "b".repeat(64);
  await assert.rejects(stage(args), { code: "V3_WEEK_STAGE_CONFLICT" });
  snapshot = structuredClone(savedSnapshot);
  const recovered = await stage({ ...args, maxItems: 1 });
  assert.strictEqual(recovered.stagedComplete, false);
  assert.strictEqual(db.state().v3SimulatedWeeklyItems.length, 2);
  assert.strictEqual(db.state().v3SimulatedWeeklyRuns[0].stageNextIndex, 1);
  assert.strictEqual((await stage({ ...args, maxItems: 1 })).stagedComplete, true);
  const bounded = database();
  const batch1 = await stage({ ...args, db: bounded, maxItems: 1 });
  assert.strictEqual(batch1.stagedComplete, false);
  assert.strictEqual(bounded.state().v3SimulatedWeeklyRuns[0].stageNextIndex, 1);
  assert.strictEqual(bounded.state().v3SimulatedWeeklyItems.length, 1);
  snapshot.snapshotDigest = "c".repeat(64);
  await assert.rejects(stage({ ...args, db: bounded, maxItems: 1 }), { code: "V3_WEEK_STAGE_CONFLICT" });
  assert.strictEqual(bounded.state().v3SimulatedWeeklyRuns[0].stageNextIndex, 1);
  snapshot = structuredClone(savedSnapshot);
  const batch2 = await stage({ ...args, db: bounded, maxItems: 1 });
  assert.strictEqual(batch2.stagedComplete, true);
  assert.strictEqual(bounded.state().v3SimulatedWeeklyItems.length, 2);
  const independentlyPosted = database();
  independentlyPosted.mutate((state) => { state.v3ReceiptWeeks[0].teamIndependentPosted = true; });
  assert.strictEqual((await stage({ ...args, db: independentlyPosted })).stagedComplete, true);
  assert.strictEqual(independentlyPosted.state().v3ReceiptWeeks[0].teamMainStarted, true);
  assert.strictEqual(independentlyPosted.state().v3ReceiptWeeks[0].teamIndependentPosted, true);
  assert.strictEqual(bounded.state().v3ReceiptWeeks[0].teamMainStarted, true);
  const concurrent = database();
  await Promise.all([stage({ ...args, db: concurrent, maxItems: 1 }), stage({ ...args, db: concurrent, maxItems: 1 })]);
  assert.strictEqual(concurrent.state().v3SimulatedWeeklyRuns[0].stageNextIndex, 2);
  assert.strictEqual(new Set(concurrent.state().v3SimulatedWeeklyItems.map((item) => item._id)).size, 2);
  console.log("V3 weekly snapshot staging tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
