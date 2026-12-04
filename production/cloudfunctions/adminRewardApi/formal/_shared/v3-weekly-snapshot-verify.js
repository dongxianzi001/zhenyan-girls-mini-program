// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { scanSimulatedWeek } = require("./v3-weekly-source-scan");
const { itemHash } = require("./v3-weekly-snapshot-stage");
const { cutoff } = require("./v3-receipt-week-fence");
function fail(code) { throw Object.assign(new Error(code), { code }); }
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal TEST-only validation. VERIFIED never means posted or withdrawable.
async function verifySimulatedWeek({ db, settlementDate, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const end = cutoff(settlementDate);
  if (!date(now) || now.getTime() < end.getTime() + 2 * 3600000) fail("V3_WEEK_NOT_SETTLEMENT_DAY");
  const snapshot = await scanSimulatedWeek({ db, settlementDate, now, runtimeContext });
  if (!snapshot || snapshot.status !== "PREVIEW_ONLY" || snapshot.fundDomain !== "TEST_SIMULATION" || snapshot.isTestData !== true
    || snapshot.settlementDate !== settlementDate || !/^[a-f0-9]{64}$/.test(snapshot.snapshotDigest || "")
    || !Array.isArray(snapshot.items) || snapshot.items.length > 5000 || snapshot.items.length !== snapshot.directCount + snapshot.teamCount
    || ![snapshot.eventCount, snapshot.directCount, snapshot.teamCount, snapshot.directTotalFen, snapshot.teamTotalFen, snapshot.fenceRevision]
      .every((n) => Number.isSafeInteger(n) && n >= 0) || !date(snapshot.fenceClosedAt) || !date(snapshot.fenceStartedAt)) fail("V3_WEEK_PREVIEW_INVALID");
  const runId = `V3_SIM_WEEK:${settlementDate}`;
  const hashes = snapshot.items.map((item) => itemHash(item, snapshot.snapshotDigest));
  const matches = (run) => run && run.domain === "V3" && run.fundDomain === "TEST_SIMULATION" && run.isTestData === true
    && run.settlementDate === settlementDate && run.snapshotDigest === snapshot.snapshotDigest && run.itemCount === snapshot.items.length
    && run.eventCount === snapshot.eventCount && run.directCount === snapshot.directCount && run.teamCount === snapshot.teamCount
    && run.directTotalFen === snapshot.directTotalFen && run.teamTotalFen === snapshot.teamTotalFen;
  const staged = await find(db, "v3SimulatedWeeklyRuns", runId);
  if (!matches(staged) || !["PREPARING", "VERIFIED"].includes(staged.status)
    || (staged.status === "PREPARING" ? staged.snapshotVerified !== false : staged.snapshotVerified !== true
      || !Array.isArray(staged.itemHashes) || JSON.stringify(staged.itemHashes) !== JSON.stringify(hashes))) fail("V3_WEEK_STAGE_CONFLICT");
  for (let start = 0; start < snapshot.items.length; start += 8) {
    const indexes = Array.from({ length: Math.min(8, snapshot.items.length - start) }, (_, offset) => start + offset);
    const items = await Promise.all(indexes.map((index) => find(db, "v3SimulatedWeeklyItems", `V3_SIM_WEEK_ITEM:${settlementDate}:${index}`)));
    for (let offset = 0; offset < indexes.length; offset++) {
      const index = indexes[offset], item = items[offset], expected = hashes[index];
      if (!item || item.domain !== "V3" || item.fundDomain !== "TEST_SIMULATION" || item.isTestData !== true
        || item.runId !== runId || item.index !== index || item.status !== "PREPARING"
        || item.itemHash !== expected || itemHash(item, snapshot.snapshotDigest) !== expected) fail("V3_WEEK_STAGE_CONFLICT");
    }
  }
  const execute = async (tx) => {
    const run = await find(tx, "v3SimulatedWeeklyRuns", runId);
    const fence = await find(tx, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`);
    const control = await find(tx, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
    if (!matches(run) || !["PREPARING", "VERIFIED"].includes(run.status)
      || (run.status === "PREPARING" ? run.snapshotVerified !== false : run.snapshotVerified !== true
        || !Array.isArray(run.itemHashes) || JSON.stringify(run.itemHashes) !== JSON.stringify(hashes))) fail("V3_WEEK_STAGE_CONFLICT");
    if (!fence || fence.domain !== "V3" || fence.week !== settlementDate || fence.status !== "CLOSED"
      || fence.revision !== snapshot.fenceRevision || fence.boundaryCount !== 0 || !date(fence.closedAt)
      || fence.closedAt.getTime() !== snapshot.fenceClosedAt.getTime()) fail("V3_WEEK_RECEIPTS_NOT_FENCED");
    if (!control || control.domain !== "V3" || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
      || !date(control.fenceStartedAt) || control.fenceStartedAt.getTime() !== snapshot.fenceStartedAt.getTime()) fail("V3_WEEK_CONTROL_NOT_READY");
    if (run.status === "VERIFIED") return { verified: false, reason: "ALREADY_VERIFIED", runId };
    await tx.collection("v3SimulatedWeeklyRuns").doc(runId).update({ data: { status: "VERIFIED", snapshotVerified: true,
      fenceRevision: snapshot.fenceRevision, fenceClosedAt: snapshot.fenceClosedAt, fenceStartedAt: snapshot.fenceStartedAt,
      itemHashes: hashes, nextIndex: 0, verifiedAt: db.serverDate(), updatedAt: db.serverDate() } });
    return { verified: true, runId, itemCount: snapshot.items.length };
  };
  const result = await runTransactionWithRetry(db, execute, { step: "v3-week-snapshot-verify" });
  return result && result.result !== undefined ? result.result : result;
}
module.exports = { verifySimulatedWeek };
