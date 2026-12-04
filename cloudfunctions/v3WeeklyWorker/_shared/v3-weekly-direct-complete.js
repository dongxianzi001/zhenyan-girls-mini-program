// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { cutoff } = require("./v3-receipt-week-fence");
const { scanDirectSources } = require("./v3-weekly-direct-source");
const { postDirectWeekItem } = require("./v3-weekly-direct-post");
const { itemHash } = require("./v3-weekly-snapshot-stage");
const { runTransactionWithRetry } = require("./transaction-retry");
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

async function completeDirectWeek({ db, settlementDate, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now.getTime() < cutoff(settlementDate).getTime() + 2 * 3600000) fail("V3_WEEK_NOT_SETTLEMENT_DAY");
  const snapshot = await scanDirectSources({ db, settlementDate, now, runtimeContext });
  const runId = `V3_SIM_DIRECT_WEEK:${settlementDate}`, run = await find(db, "v3SimulatedDirectWeeklyRuns", runId);
  const hashes = snapshot.items.map((item) => itemHash(item, snapshot.snapshotDigest));
  const matches = (r) => r && r.domain === "V3" && r.fundDomain === "TEST_SIMULATION" && r.isTestData === true
    && ["VERIFIED", "SIMULATION_COMPLETE"].includes(r.status) && r.snapshotVerified === true && r.settlementDate === settlementDate
    && r.snapshotDigest === snapshot.snapshotDigest && r.eventCount === snapshot.eventCount && r.directTotalFen === snapshot.directTotalFen
    && r.itemCount === snapshot.items.length && r.stageNextIndex === r.itemCount && r.nextIndex === r.itemCount
    && Array.isArray(r.itemHashes) && JSON.stringify(r.itemHashes) === JSON.stringify(hashes)
    && r.fenceRevision === snapshot.fenceRevision && r.fenceClosedAt instanceof Date && r.fenceStartedAt instanceof Date
    && r.fenceClosedAt.getTime() === snapshot.fenceClosedAt.getTime() && r.fenceStartedAt.getTime() === snapshot.fenceStartedAt.getTime();
  if (!matches(run)) fail("V3_DIRECT_WEEK_RUN_INCOMPLETE");
  for (let index = 0; index < hashes.length; index++) {
    const result = await postDirectWeekItem({ db, settlementDate, index, now, runtimeContext });
    if (!result || result.posted !== false || !["ALREADY_POSTED", "ALREADY_POSTED_BY_WEEK"].includes(result.reason)) fail("V3_DIRECT_WEEK_AUDIT_INCONSISTENT");
  }
  const result = await runTransactionWithRetry(db, async (tx) => {
    const current = await find(tx, "v3SimulatedDirectWeeklyRuns", runId);
    const fence = await find(tx, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`);
    const control = await find(tx, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
    if (!matches(current)) fail("V3_DIRECT_WEEK_RUN_INCOMPLETE");
    if (!fence || fence.domain !== "V3" || fence.week !== settlementDate || fence.status !== "CLOSED" || fence.boundaryCount !== 0
      || fence.revision !== snapshot.fenceRevision || !(fence.closedAt instanceof Date) || fence.closedAt.getTime() !== snapshot.fenceClosedAt.getTime()
      || !control || control.domain !== "V3" || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
      || !(control.fenceStartedAt instanceof Date) || control.fenceStartedAt.getTime() !== snapshot.fenceStartedAt.getTime()) fail("V3_WEEK_RECEIPTS_NOT_FENCED");
    if (current.status === "SIMULATION_COMPLETE") return { completed: false, reason: "ALREADY_COMPLETE", runId };
    await tx.collection("v3SimulatedDirectWeeklyRuns").doc(runId).update({ data: { status: "SIMULATION_COMPLETE", completedAt: db.serverDate(), updatedAt: db.serverDate() } });
    return { completed: true, runId, itemCount: current.itemCount };
  }, { step: "v3-direct-week-complete" });
  return result && result.result !== undefined ? result.result : result;
}
module.exports = { completeDirectWeek };
