const assert = require("assert");
const { database } = require("../v3-weekly-simulated-post/run");
const { postSimulatedWeeklyItem } = require("../../cloudfunctions/shared/v3-weekly-simulated-post");
const { completeSimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-simulated-complete");
const { itemHash } = require("../../cloudfunctions/shared/v3-weekly-snapshot-stage");
async function main() {
  const db = database(), args = { db, settlementDate: "2026-10-28", now: new Date("2026-10-27T16:00:00Z"), runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" } };
  await assert.rejects(completeSimulatedWeek({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(completeSimulatedWeek(args), { code: "V3_WEEK_RUN_INCOMPLETE" });
  await postSimulatedWeeklyItem({ ...args, index: 0 }); await postSimulatedWeeklyItem({ ...args, index: 1 });
  db.mutate((s) => { s.v3SimulatedWeeklyPosted[0].amountFen++; });
  await assert.rejects(completeSimulatedWeek(args), { code: "V3_WEEK_AUDIT_INCONSISTENT" });
  db.mutate((s) => { s.v3SimulatedWeeklyPosted[0].amountFen--; });
  assert.strictEqual((await completeSimulatedWeek(args)).completed, true);
  assert.strictEqual(db.state().v3SimulatedWeeklyRuns[0].status, "SIMULATION_COMPLETE");
  assert.strictEqual((await completeSimulatedWeek(args)).reason, "ALREADY_COMPLETE");
  assert.deepStrictEqual(db.state().wallets, [{ _id: "old", availableFen: 100 }]);
  const many = database();
  await postSimulatedWeeklyItem({ ...args, db: many, index: 0 });
  many.mutate((s) => {
    const run = s.v3SimulatedWeeklyRuns[0], originalItem = s.v3SimulatedWeeklyItems[0], originalPosted = s.v3SimulatedWeeklyPosted[0];
    run.itemCount = 17; run.nextIndex = 17; run.directCount = 17; run.teamCount = 0;
    run.directTotalFen = 17 * originalItem.amountFen; run.teamTotalFen = 0; run.itemHashes = [];
    s.v3SimulatedWeeklyItems = []; s.v3SimulatedWeeklyPosted = [];
    for (let index = 0; index < 17; index++) {
      const rewardId = `reward-${index}`, itemId = `V3_SIM_WEEK_ITEM:2026-10-28:${index}`;
      const item = { ...originalItem, _id: itemId, index, rewardId };
      item.itemHash = itemHash(item, run.snapshotDigest); run.itemHashes.push(item.itemHash);
      s.v3SimulatedWeeklyItems.push(item);
      s.v3SimulatedWeeklyPosted.push({ ...originalPosted, _id: `V3_SIM_WEEK_POSTED:${rewardId}`, itemId, rewardId, itemHash: item.itemHash });
    }
    s.v3SimulatedWeeklyPosted[16].amountFen++;
  });
  await assert.rejects(completeSimulatedWeek({ ...args, db: many }), { code: "V3_WEEK_AUDIT_INCONSISTENT" });
  assert.strictEqual(many.state().v3SimulatedWeeklyRuns[0].status, "VERIFIED");
  many.mutate((s) => { s.v3SimulatedWeeklyPosted[16].amountFen--; });
  assert.strictEqual((await completeSimulatedWeek({ ...args, db: many })).completed, true);
  console.log("V3 simulated weekly completion tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
