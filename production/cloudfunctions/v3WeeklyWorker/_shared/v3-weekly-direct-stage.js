// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { scanDirectSources } = require("./v3-weekly-direct-source");
const { itemHash } = require("./v3-weekly-snapshot-stage");
const { cutoff } = require("./v3-receipt-week-fence");
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(tx, name, id) { return (await tx.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }

// Isolated preparation only: it cannot post, settle, or modify a wallet.
async function stageDirectWeek({ db, settlementDate, now = new Date(), runtimeContext = {}, maxItems = 20 }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (!Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 100) fail("V3_WEEK_STAGE_LIMIT_INVALID");
  const snapshot = await scanDirectSources({ db, settlementDate, now, runtimeContext });
  const runId = `V3_SIM_DIRECT_WEEK:${settlementDate}`;
  const matches = (r) => r && r.domain === "V3" && r.fundDomain === "TEST_SIMULATION" && r.isTestData === true
    && r.settlementDate === settlementDate && r.status === "PREPARING" && r.snapshotVerified === false
    && r.snapshotDigest === snapshot.snapshotDigest && r.itemCount === snapshot.items.length
    && r.eventCount === snapshot.eventCount && r.directTotalFen === snapshot.directTotalFen;
  async function transact(callback) {
    let result;
    try { result = await runTransactionWithRetry(db, callback, { step: "v3-direct-week-stage" }); }
    catch (error) {
      if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
      result = await runTransactionWithRetry(db, callback, { step: "v3-direct-week-stage-recheck" });
    }
    return result && result.result !== undefined ? result.result : result;
  }
  let next = (await transact(async (tx) => {
    const existing = await find(tx, "v3SimulatedDirectWeeklyRuns", runId);
    if (existing) {
      if (!matches(existing) || !Number.isSafeInteger(existing.stageNextIndex) || existing.stageNextIndex < 0
        || existing.stageNextIndex > snapshot.items.length) fail("V3_DIRECT_WEEK_STAGE_CONFLICT");
      return { next: existing.stageNextIndex };
    }
    await tx.collection("v3SimulatedDirectWeeklyRuns").add({ data: { _id: runId, domain: "V3", fundDomain: "TEST_SIMULATION",
      isTestData: true, settlementDate, status: "PREPARING", snapshotVerified: false, snapshotDigest: snapshot.snapshotDigest,
      eventCount: snapshot.eventCount, directTotalFen: snapshot.directTotalFen, itemCount: snapshot.items.length,
      stageNextIndex: 0, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
    return { next: 0 };
  })).next;
  let processed = 0;
  while (next < snapshot.items.length && processed < maxItems) {
    next = (await transact(async (tx) => {
      const run = await find(tx, "v3SimulatedDirectWeeklyRuns", runId);
      if (!matches(run) || !Number.isSafeInteger(run.stageNextIndex) || run.stageNextIndex < 0 || run.stageNextIndex > snapshot.items.length) fail("V3_DIRECT_WEEK_STAGE_CONFLICT");
      const index = run.stageNextIndex;
      if (index === snapshot.items.length) return { next: index };
      const item = snapshot.items[index], hash = itemHash(item, snapshot.snapshotDigest), id = `V3_SIM_DIRECT_WEEK_ITEM:${settlementDate}:${index}`;
      const existing = await find(tx, "v3SimulatedDirectWeeklyItems", id);
      if (existing) {
        if (existing.domain !== "V3" || existing.fundDomain !== "TEST_SIMULATION" || existing.isTestData !== true
          || existing.runId !== runId || existing.index !== index || existing.status !== "PREPARING"
          || existing.itemHash !== hash || itemHash(existing, snapshot.snapshotDigest) !== hash) fail("V3_DIRECT_WEEK_STAGE_CONFLICT");
      } else await tx.collection("v3SimulatedDirectWeeklyItems").add({ data: Object.assign({}, item, { _id: id, domain: "V3",
        fundDomain: "TEST_SIMULATION", isTestData: true, runId, index, status: "PREPARING", itemHash: hash, createdAt: db.serverDate() }) });
      await tx.collection("v3SimulatedDirectWeeklyRuns").doc(runId).update({ data: { stageNextIndex: index + 1, updatedAt: db.serverDate() } });
      return { next: index + 1 };
    })).next;
    processed++;
  }
  return { runId, status: "PREPARING", itemCount: snapshot.items.length, stagedComplete: next === snapshot.items.length, processed };
}
async function verifyDirectWeek({ db, settlementDate, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now.getTime() < cutoff(settlementDate).getTime() + 2 * 3600000) fail("V3_WEEK_NOT_SETTLEMENT_DAY");
  const snapshot = await scanDirectSources({ db, settlementDate, now, runtimeContext });
  const runId = `V3_SIM_DIRECT_WEEK:${settlementDate}`, hashes = snapshot.items.map((item) => itemHash(item, snapshot.snapshotDigest));
  const matches = (run) => run && run.domain === "V3" && run.fundDomain === "TEST_SIMULATION" && run.isTestData === true
    && run.settlementDate === settlementDate && run.snapshotDigest === snapshot.snapshotDigest
    && run.itemCount === snapshot.items.length && run.eventCount === snapshot.eventCount
    && run.directTotalFen === snapshot.directTotalFen && run.stageNextIndex === snapshot.items.length;
  const run = await find(db, "v3SimulatedDirectWeeklyRuns", runId);
  if (!matches(run) || !["PREPARING", "VERIFIED"].includes(run.status)
    || (run.status === "PREPARING" ? run.snapshotVerified !== false : run.snapshotVerified !== true
      || JSON.stringify(run.itemHashes) !== JSON.stringify(hashes))) fail("V3_DIRECT_WEEK_STAGE_CONFLICT");
  for (let i = 0; i < hashes.length; i++) {
    const item = await find(db, "v3SimulatedDirectWeeklyItems", `V3_SIM_DIRECT_WEEK_ITEM:${settlementDate}:${i}`);
    if (!item || item.domain !== "V3" || item.fundDomain !== "TEST_SIMULATION" || item.isTestData !== true
      || item.runId !== runId || item.index !== i || item.status !== "PREPARING" || item.itemHash !== hashes[i]
      || itemHash(item, snapshot.snapshotDigest) !== hashes[i]) fail("V3_DIRECT_WEEK_STAGE_CONFLICT");
  }
  const result = await runTransactionWithRetry(db, async (tx) => {
    const current = await find(tx, "v3SimulatedDirectWeeklyRuns", runId);
    const fence = await find(tx, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`);
    const control = await find(tx, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
    if (!matches(current) || !["PREPARING", "VERIFIED"].includes(current.status)
      || (current.status === "PREPARING" ? current.snapshotVerified !== false : current.snapshotVerified !== true
        || JSON.stringify(current.itemHashes) !== JSON.stringify(hashes))) fail("V3_DIRECT_WEEK_STAGE_CONFLICT");
    if (!fence || fence.domain !== "V3" || fence.week !== settlementDate || fence.status !== "CLOSED"
      || fence.revision !== snapshot.fenceRevision || fence.boundaryCount !== 0 || !(fence.closedAt instanceof Date)
      || fence.closedAt.getTime() !== snapshot.fenceClosedAt.getTime() || !control || control.domain !== "V3"
      || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true || !(control.fenceStartedAt instanceof Date)
      || control.fenceStartedAt.getTime() !== snapshot.fenceStartedAt.getTime()) fail("V3_WEEK_RECEIPTS_NOT_FENCED");
    if (current.status === "VERIFIED") return { verified: false, reason: "ALREADY_VERIFIED", runId };
    await tx.collection("v3SimulatedDirectWeeklyRuns").doc(runId).update({ data: { status: "VERIFIED", snapshotVerified: true,
      fenceRevision: snapshot.fenceRevision, fenceClosedAt: snapshot.fenceClosedAt, fenceStartedAt: snapshot.fenceStartedAt,
      itemHashes: hashes, nextIndex: 0, verifiedAt: db.serverDate(), updatedAt: db.serverDate() } });
    return { verified: true, runId, itemCount: hashes.length };
  }, { step: "v3-direct-week-verify" });
  return result && result.result !== undefined ? result.result : result;
}
module.exports = { stageDirectWeek, verifyDirectWeek };
