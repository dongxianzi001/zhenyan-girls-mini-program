// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { itemHash } = require("./v3-weekly-snapshot-stage");
const { cutoff } = require("./v3-receipt-week-fence");
const { validReadyTeamPosting } = require("./v3-weekly-team-ready-proof");
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }
function validRun(run, week) {
  return run && run.domain === "V3" && run.fundDomain === "TEST_SIMULATION" && run.isTestData === true
    && run.settlementDate === week && ["VERIFIED", "SIMULATION_COMPLETE"].includes(run.status) && run.snapshotVerified === true
    && /^[a-f0-9]{64}$/.test(run.snapshotDigest || "") && Number.isSafeInteger(run.itemCount) && run.itemCount >= 0
    && run.itemCount <= 5000 && run.nextIndex === run.itemCount && Array.isArray(run.itemHashes) && run.itemHashes.length === run.itemCount
    && [run.directCount, run.teamCount, run.directTotalFen, run.teamTotalFen, run.fenceRevision].every((n) => Number.isSafeInteger(n) && n >= 0)
    && run.directCount + run.teamCount === run.itemCount && date(run.fenceClosedAt) && date(run.fenceStartedAt);
}

// Internal TEST-only audit and status transition. This does not settle funds.
async function completeSimulatedWeek({ db, settlementDate, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const end = cutoff(settlementDate);
  if (!date(now) || now.getTime() < end.getTime() + 2 * 3600000) fail("V3_WEEK_NOT_SETTLEMENT_DAY");
  const runId = `V3_SIM_WEEK:${settlementDate}`, run = await find(db, "v3SimulatedWeeklyRuns", runId);
  if (!validRun(run, settlementDate)) fail("V3_WEEK_RUN_INCOMPLETE");
  let directCount = 0, teamCount = 0, directTotalFen = 0, teamTotalFen = 0;
  for (let start = 0; start < run.itemCount; start += 8) {
    const indexes = Array.from({ length: Math.min(8, run.itemCount - start) }, (_, offset) => start + offset);
    const items = await Promise.all(indexes.map((index) => find(db, "v3SimulatedWeeklyItems", `V3_SIM_WEEK_ITEM:${settlementDate}:${index}`)));
    for (let offset = 0; offset < indexes.length; offset++) {
      const index = indexes[offset], item = items[offset];
      if (!item || item.domain !== "V3" || item.fundDomain !== "TEST_SIMULATION" || item.isTestData !== true || item.status !== "PREPARING"
        || item.runId !== runId || item.index !== index || !["DIRECT", "TEAM"].includes(item.type) || !Number.isSafeInteger(item.amountFen) || item.amountFen < 0
        || item.itemHash !== run.itemHashes[index] || itemHash(item, run.snapshotDigest) !== run.itemHashes[index]) fail("V3_WEEK_AUDIT_INCONSISTENT");
    }
    const postedItems = await Promise.all(items.map((item) => find(db, "v3SimulatedWeeklyPosted", `V3_SIM_WEEK_POSTED:${item.rewardId}`)));
    for (let offset = 0; offset < indexes.length; offset++) {
      const index = indexes[offset], item = items[offset], posted = postedItems[offset];
      const itemId = `V3_SIM_WEEK_ITEM:${settlementDate}:${index}`;
      if (!posted || posted.domain !== "V3" || posted.fundDomain !== "TEST_SIMULATION" || posted.isTestData !== true || posted.status !== "SIMULATED_POSTED"
        || posted.settlementDate !== settlementDate || !((posted.runId === runId && posted.itemId === itemId && posted.itemHash === item.itemHash)
          || (posted.legacyRunId === runId && posted.legacyItemId === itemId && posted.legacyItemHash === item.itemHash))
        || posted.rewardId !== item.rewardId || posted.type !== item.type || posted.eventId !== item.eventId
        || posted.beneficiaryMemberId !== item.beneficiaryMemberId || posted.amountFen !== item.amountFen) fail("V3_WEEK_AUDIT_INCONSISTENT");
      if (posted.runId !== runId) {
        if (item.type === "TEAM") {
          const [eventRun, eventItem] = await Promise.all([find(db, "v3SimulatedTeamEventRuns", posted.runId), find(db, "v3SimulatedTeamEventItems", posted.itemId)]);
          if (!validReadyTeamPosting({ posted, run: eventRun, item: eventItem, settlementDate, mainItem: item })) fail("V3_WEEK_AUDIT_INCONSISTENT");
        } else {
        const [directRun, directItem] = await Promise.all([find(db, "v3SimulatedDirectWeeklyRuns", posted.runId), find(db, "v3SimulatedDirectWeeklyItems", posted.itemId)]);
        if (item.type !== "DIRECT" || posted.runId !== `V3_SIM_DIRECT_WEEK:${settlementDate}` || !directRun || directRun.domain !== "V3"
          || directRun.fundDomain !== "TEST_SIMULATION" || directRun.isTestData !== true || !["VERIFIED", "SIMULATION_COMPLETE"].includes(directRun.status) || directRun.snapshotVerified !== true
          || directRun.settlementDate !== settlementDate || !/^[a-f0-9]{64}$/.test(directRun.snapshotDigest || "")
          || !Number.isSafeInteger(directRun.itemCount) || !Number.isSafeInteger(directRun.nextIndex) || !directItem
          || directItem.runId !== directRun._id || !Number.isSafeInteger(directItem.index) || directItem.index < 0
          || directItem.index >= directRun.nextIndex || directItem.index >= directRun.itemCount || !Array.isArray(directRun.itemHashes)
          || directRun.itemHashes.length !== directRun.itemCount || directRun.itemHashes[directItem.index] !== directItem.itemHash
          || itemHash(directItem, directRun.snapshotDigest) !== directItem.itemHash || posted.itemHash !== directItem.itemHash
          || directItem.rewardId !== item.rewardId || directItem.eventId !== item.eventId || directItem.amountFen !== item.amountFen
          || directItem.beneficiaryMemberId !== item.beneficiaryMemberId) fail("V3_WEEK_AUDIT_INCONSISTENT");
        }
      }
      if (item.type === "DIRECT") { directCount++; directTotalFen += item.amountFen; }
      else { teamCount++; teamTotalFen += item.amountFen; }
      if (!Number.isSafeInteger(directTotalFen) || !Number.isSafeInteger(teamTotalFen)) fail("V3_WEEK_AUDIT_INCONSISTENT");
    }
  }
  if (directCount !== run.directCount || teamCount !== run.teamCount || directTotalFen !== run.directTotalFen || teamTotalFen !== run.teamTotalFen) fail("V3_WEEK_AUDIT_INCONSISTENT");
  const execute = async (tx) => {
    const current = await find(tx, "v3SimulatedWeeklyRuns", runId);
    const fence = await find(tx, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`);
    const control = await find(tx, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
    if (!validRun(current, settlementDate) || current.snapshotDigest !== run.snapshotDigest || current.itemCount !== run.itemCount
      || current.directCount !== run.directCount || current.teamCount !== run.teamCount || current.directTotalFen !== run.directTotalFen
      || current.teamTotalFen !== run.teamTotalFen || JSON.stringify(current.itemHashes) !== JSON.stringify(run.itemHashes)) fail("V3_WEEK_RUN_INCOMPLETE");
    if (!fence || fence.domain !== "V3" || fence.week !== settlementDate || fence.status !== "CLOSED" || fence.boundaryCount !== 0
      || fence.revision !== current.fenceRevision || !date(fence.closedAt) || fence.closedAt.getTime() !== current.fenceClosedAt.getTime()) fail("V3_WEEK_RECEIPTS_NOT_FENCED");
    if (!control || control.domain !== "V3" || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
      || !date(control.fenceStartedAt) || control.fenceStartedAt.getTime() !== current.fenceStartedAt.getTime()) fail("V3_WEEK_CONTROL_NOT_READY");
    if (current.status === "SIMULATION_COMPLETE") return { completed: false, reason: "ALREADY_COMPLETE", runId };
    await tx.collection("v3SimulatedWeeklyRuns").doc(runId).update({ data: { status: "SIMULATION_COMPLETE", completedAt: db.serverDate(), updatedAt: db.serverDate() } });
    return { completed: true, runId, itemCount: current.itemCount };
  };
  const result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-week-complete" });
  return result && result.result !== undefined ? result.result : result;
}
module.exports = { completeSimulatedWeek };
