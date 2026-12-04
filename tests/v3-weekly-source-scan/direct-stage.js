const assert = require("assert");
const { fixture, database } = require("./run");
const { stageDirectWeek, verifyDirectWeek } = require("../../cloudfunctions/shared/v3-weekly-direct-stage");
const { postDirectWeekItem } = require("../../cloudfunctions/shared/v3-weekly-direct-post");
const { completeDirectWeek } = require("../../cloudfunctions/shared/v3-weekly-direct-complete");
const { itemHash } = require("../../cloudfunctions/shared/v3-weekly-snapshot-stage");
async function main() {
  const state = fixture();
  state.v3EconomicTasks[1].status = "PENDING";
  state.v3SimulatedMarketSources = [];
  state.v3SimulatedDirectWeeklyRuns = [];
  state.v3SimulatedDirectWeeklyItems = [];
  state.v3SimulatedWeeklyPosted = [];
  const args = { db: database(state), settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"),
    runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" }, maxItems: 1 };
  const result = await stageDirectWeek(args);
  assert.strictEqual(result.stagedComplete, true);
  assert.strictEqual(state.v3SimulatedDirectWeeklyItems.length, 1);
  assert.strictEqual(state.v3SimulatedDirectWeeklyRuns[0].snapshotVerified, false);
  assert.strictEqual((await stageDirectWeek(args)).processed, 0);
  state.v3SimulatedDirectSources[0].amountFen++;
  await assert.rejects(stageDirectWeek(args), { code: "V3_WEEK_DIRECT_INVALID" });
  assert.strictEqual(state.v3SimulatedDirectWeeklyItems.length, 1);
  state.v3SimulatedDirectSources[0].amountFen--;
  state.v3SimulatedDirectWeeklyItems[0].amountFen++;
  await assert.rejects(verifyDirectWeek(args), { code: "V3_DIRECT_WEEK_STAGE_CONFLICT" });
  state.v3SimulatedDirectWeeklyItems[0].amountFen--;
  assert.strictEqual((await verifyDirectWeek(args)).verified, true);
  assert.strictEqual((await verifyDirectWeek(args)).reason, "ALREADY_VERIFIED");
  assert.strictEqual(state.v3SimulatedDirectWeeklyRuns[0].snapshotVerified, true);
  assert.strictEqual((await postDirectWeekItem({ ...args, index: 0 })).posted, true);
  assert.strictEqual((await postDirectWeekItem({ ...args, index: 0 })).reason, "ALREADY_POSTED");
  assert.strictEqual(state.v3SimulatedWeeklyPosted.length, 1);
  assert.strictEqual(state.v3SimulatedWeeklyPosted[0].fundDomain, "TEST_SIMULATION");
  assert.strictEqual((await completeDirectWeek(args)).completed, true);
  assert.strictEqual((await completeDirectWeek(args)).reason, "ALREADY_COMPLETE");
  assert.strictEqual((await postDirectWeekItem({ ...args, index: 0 })).reason, "ALREADY_POSTED");
  const collision = fixture();
  collision.v3SimulatedDirectWeeklyRuns = [];
  collision.v3SimulatedDirectWeeklyItems = [];
  collision.v3SimulatedWeeklyPosted = [];
  const collisionArgs = { ...args, db: database(collision), index: 0 };
  await stageDirectWeek(collisionArgs);
  await verifyDirectWeek(collisionArgs);
  collision.v3SimulatedWeeklyPosted.push({ _id: `V3_SIM_WEEK_POSTED:${collision.v3SimulatedDirectWeeklyItems[0].rewardId}`,
    runId: "V3_SIM_WEEK:2026-10-28", status: "SIMULATED_POSTED", fundDomain: "TEST_SIMULATION" });
  await assert.rejects(postDirectWeekItem(collisionArgs), { code: "V3_DIRECT_WEEK_POST_CONFLICT" });
  assert.strictEqual(collision.v3SimulatedWeeklyPosted.length, 1);
  assert.strictEqual(collision.v3SimulatedDirectWeeklyRuns[0].nextIndex, 0);
  const item = collision.v3SimulatedDirectWeeklyItems[0], legacyDigest = "a".repeat(64);
  const legacyItem = { ...item, _id: "legacy-item", runId: "V3_SIM_WEEK:2026-10-28", index: 0 };
  legacyItem.itemHash = itemHash(legacyItem, legacyDigest);
  collision.v3SimulatedWeeklyItems = [legacyItem];
  collision.v3SimulatedWeeklyRuns = [{ _id: legacyItem.runId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
    status: "SIMULATION_COMPLETE", snapshotVerified: true, settlementDate: "2026-10-28", snapshotDigest: legacyDigest,
    itemCount: 1, nextIndex: 1, itemHashes: [legacyItem.itemHash] }];
  Object.assign(collision.v3SimulatedWeeklyPosted[0], { domain: "V3", isTestData: true, type: "DIRECT", itemId: legacyItem._id,
    itemHash: legacyItem.itemHash, rewardId: item.rewardId, eventId: item.eventId, amountFen: item.amountFen,
    beneficiaryMemberId: item.beneficiaryMemberId, settlementDate: "2026-10-28" });
  assert.strictEqual((await postDirectWeekItem(collisionArgs)).reason, "ALREADY_POSTED_BY_WEEK");
  assert.strictEqual((await postDirectWeekItem(collisionArgs)).reason, "ALREADY_POSTED_BY_WEEK");
  assert.strictEqual(collision.v3SimulatedWeeklyPosted.length, 1);
  assert.strictEqual((await completeDirectWeek(collisionArgs)).completed, true);
  await assert.rejects(stageDirectWeek({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  console.log("Independent DIRECT week staging passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
