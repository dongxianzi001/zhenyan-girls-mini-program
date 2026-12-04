// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { cutoff } = require("./v3-receipt-week-fence");
const { itemHash } = require("./v3-weekly-snapshot-stage");
const { validateDirectSource } = require("./v3-weekly-direct-source");
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(tx, name, id) { return (await tx.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// The canonical posted ID is shared with the existing weekly path, so the two
// lanes cannot create a second simulated entry for the same reward.
async function postDirectWeekItem({ db, settlementDate, index, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now.getTime() < cutoff(settlementDate).getTime() + 2 * 3600000
    || !Number.isSafeInteger(index) || index < 0) fail("V3_WEEK_POST_INVALID");
  const runId = `V3_SIM_DIRECT_WEEK:${settlementDate}`, itemId = `V3_SIM_DIRECT_WEEK_ITEM:${settlementDate}:${index}`;
  const result = await runTransactionWithRetry(db, async (tx) => {
    // CloudBase can reject concurrent operations on the same transaction.
    const run = await find(tx, "v3SimulatedDirectWeeklyRuns", runId);
    const fence = await find(tx, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`);
    const control = await find(tx, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
    const item = await find(tx, "v3SimulatedDirectWeeklyItems", itemId);
    if (!run || run.domain !== "V3" || run.fundDomain !== "TEST_SIMULATION" || run.isTestData !== true
      || !["VERIFIED", "SIMULATION_COMPLETE"].includes(run.status) || run.snapshotVerified !== true || run.settlementDate !== settlementDate
      || !/^[a-f0-9]{64}$/.test(run.snapshotDigest || "") || !Number.isSafeInteger(run.itemCount) || index >= run.itemCount
      || !Number.isSafeInteger(run.nextIndex) || run.nextIndex < 0 || run.nextIndex > run.itemCount
      || !Array.isArray(run.itemHashes) || run.itemHashes.length !== run.itemCount) fail("V3_DIRECT_WEEK_RUN_INVALID");
    if (!fence || fence.domain !== "V3" || fence.week !== settlementDate || fence.status !== "CLOSED" || fence.boundaryCount !== 0
      || fence.revision !== run.fenceRevision || !(fence.closedAt instanceof Date) || !(run.fenceClosedAt instanceof Date)
      || fence.closedAt.getTime() !== run.fenceClosedAt.getTime() || !control || control.domain !== "V3"
      || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
      || !(control.fenceStartedAt instanceof Date) || !(run.fenceStartedAt instanceof Date)
      || control.fenceStartedAt.getTime() !== run.fenceStartedAt.getTime()) fail("V3_WEEK_RECEIPTS_NOT_FENCED");
    if (!item || item.domain !== "V3" || item.fundDomain !== "TEST_SIMULATION" || item.isTestData !== true
      || item.runId !== runId || item.index !== index || item.status !== "PREPARING" || item.type !== "DIRECT"
      || item.itemHash !== run.itemHashes[index] || itemHash(item, run.snapshotDigest) !== item.itemHash) fail("V3_DIRECT_WEEK_ITEM_INVALID");
    const postedId = `V3_SIM_WEEK_POSTED:${item.rewardId}`, prior = await find(tx, "v3SimulatedWeeklyPosted", postedId);
    if (run.nextIndex > index && prior && prior.runId === runId) {
      if (!prior || prior.runId !== runId || prior.itemId !== itemId || prior.itemHash !== item.itemHash
        || prior.domain !== "V3" || prior.fundDomain !== "TEST_SIMULATION" || prior.isTestData !== true
        || prior.status !== "SIMULATED_POSTED" || prior.type !== "DIRECT" || prior.eventId !== item.eventId
        || prior.rewardId !== item.rewardId || prior.amountFen !== item.amountFen
        || prior.beneficiaryMemberId !== item.beneficiaryMemberId || prior.settlementDate !== settlementDate) fail("V3_DIRECT_WEEK_POST_CONFLICT");
      return { posted: false, reason: "ALREADY_POSTED", index };
    }
    if (run.nextIndex < index || (run.nextIndex > index && !prior) || (run.status === "SIMULATION_COMPLETE" && run.nextIndex <= index)) fail("V3_DIRECT_WEEK_POST_CONFLICT");
    const event = await find(tx, "v3EconomicEvents", item.eventId);
    const order = await find(tx, "orders", item.orderId);
    const task = await find(tx, "v3EconomicTasks", `V3_TASK:DIRECT_SIMULATION:${item.eventId}`);
    const source = await find(tx, "v3SimulatedDirectSources", item.rewardId);
    const reward = await find(tx, "v3SimulatedDirectRewards", item.rewardId);
    const verified = validateDirectSource({ settlementDate, event, order, task, source, reward });
    if (item.rewardId !== `V3_SIM_DIRECT:${item.eventId}` || item.orderId !== event.orderId || item.level !== null
      || item.beneficiaryMemberId !== verified.beneficiaryMemberId || item.amountFen !== verified.amountFen
      || item.ruleVersion !== reward.ruleVersion || item.evidenceHash !== verified.evidenceHash) fail("V3_DIRECT_WEEK_ITEM_INVALID");
    if (prior) {
      const legacyRunId = `V3_SIM_WEEK:${settlementDate}`;
      const legacyRun = await find(tx, "v3SimulatedWeeklyRuns", legacyRunId);
      const legacyItem = prior.itemId && await find(tx, "v3SimulatedWeeklyItems", prior.itemId);
      if (prior.domain !== "V3" || prior.fundDomain !== "TEST_SIMULATION" || prior.isTestData !== true
        || prior.status !== "SIMULATED_POSTED" || prior.type !== "DIRECT" || prior.runId !== legacyRunId
        || prior.rewardId !== item.rewardId || prior.eventId !== item.eventId || prior.amountFen !== item.amountFen
        || prior.beneficiaryMemberId !== item.beneficiaryMemberId || prior.settlementDate !== settlementDate
        || !legacyRun || legacyRun.domain !== "V3" || legacyRun.fundDomain !== "TEST_SIMULATION" || legacyRun.isTestData !== true
        || legacyRun.status !== "SIMULATION_COMPLETE" || legacyRun.snapshotVerified !== true || legacyRun.settlementDate !== settlementDate
        || !/^[a-f0-9]{64}$/.test(legacyRun.snapshotDigest || "") || !Number.isSafeInteger(legacyRun.itemCount)
        || legacyRun.itemCount < 1 || legacyRun.nextIndex !== legacyRun.itemCount
        || !legacyItem || legacyItem.runId !== legacyRunId || legacyItem.type !== "DIRECT" || legacyItem.rewardId !== item.rewardId
        || !Number.isSafeInteger(legacyItem.index) || legacyItem.index < 0 || legacyItem.index >= legacyRun.itemCount
        || legacyItem.itemHash !== prior.itemHash || !Array.isArray(legacyRun.itemHashes) || legacyRun.itemHashes.length !== legacyRun.itemCount
        || legacyRun.itemHashes[legacyItem.index] !== legacyItem.itemHash || itemHash(legacyItem, legacyRun.snapshotDigest) !== legacyItem.itemHash) fail("V3_DIRECT_WEEK_POST_CONFLICT");
      if (run.nextIndex === index) await tx.collection("v3SimulatedDirectWeeklyRuns").doc(runId).update({ data: { nextIndex: index + 1, updatedAt: db.serverDate() } });
      return { posted: false, reason: "ALREADY_POSTED_BY_WEEK", index };
    }
    await tx.collection("v3SimulatedWeeklyPosted").add({ data: { _id: postedId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
      status: "SIMULATED_POSTED", settlementDate, runId, itemId, rewardId: item.rewardId, itemHash: item.itemHash,
      type: "DIRECT", eventId: item.eventId, beneficiaryMemberId: item.beneficiaryMemberId, amountFen: item.amountFen, createdAt: db.serverDate() } });
    await tx.collection("v3SimulatedDirectWeeklyRuns").doc(runId).update({ data: { nextIndex: index + 1, updatedAt: db.serverDate() } });
    return { posted: true, index };
  }, { step: "v3-direct-week-post" });
  return result && result.result !== undefined ? result.result : result;
}
module.exports = { postDirectWeekItem };
