// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("crypto");
const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { scanSimulatedWeek } = require("./v3-weekly-source-scan");
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(tx, name, id) { return (await tx.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }
function itemHash(item, snapshotDigest) {
  return createHash("sha256").update(JSON.stringify(["V3_WEEK_SIMULATION_ITEM_2", snapshotDigest, item.rewardId,
    item.type, item.eventId, item.orderId, item.beneficiaryMemberId, item.level, item.amountFen, item.ruleVersion, item.evidenceHash]), "utf8").digest("hex");
}
async function transact(db, callback) {
  let result;
  try { result = await runTransactionWithRetry(db, callback, { step: "v3-week-snapshot-stage" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, callback, { step: "v3-week-snapshot-stage-recheck" });
  }
  return result && result.result !== undefined ? result.result : result;
}

// Internal only. Always rescan on the server; never accept a client snapshot.
// PREPARING is not authorization to post, settle, or touch any wallet.
async function stageSimulatedWeek({ db, settlementDate, now = new Date(), runtimeContext = {}, maxItems = 20 }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (!Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 100) fail("V3_WEEK_STAGE_LIMIT_INVALID");
  const snapshot = await scanSimulatedWeek({ db, settlementDate, now, runtimeContext });
  if (!snapshot || snapshot.status !== "PREVIEW_ONLY" || snapshot.fundDomain !== "TEST_SIMULATION" || snapshot.isTestData !== true
    || snapshot.settlementDate !== settlementDate || !/^[a-f0-9]{64}$/.test(snapshot.snapshotDigest || "")
    || !Array.isArray(snapshot.items) || snapshot.items.length > 5000 || snapshot.items.length !== snapshot.directCount + snapshot.teamCount
    || snapshot.items.some((item) => !item || !/^[a-f0-9]{64}$/.test(item.evidenceHash || ""))
    || ![snapshot.eventCount, snapshot.directCount, snapshot.teamCount, snapshot.directTotalFen, snapshot.teamTotalFen].every((n) => Number.isSafeInteger(n) && n >= 0)) fail("V3_WEEK_PREVIEW_INVALID");
  const runId = `V3_SIM_WEEK:${settlementDate}`;
  const sameRun = (row) => row && row.domain === "V3" && row.fundDomain === "TEST_SIMULATION" && row.isTestData === true
    && row.settlementDate === settlementDate && row.status === "PREPARING" && row.snapshotVerified === false
    && row.snapshotDigest === snapshot.snapshotDigest && row.itemCount === snapshot.items.length && row.eventCount === snapshot.eventCount
    && row.directCount === snapshot.directCount && row.teamCount === snapshot.teamCount
    && row.directTotalFen === snapshot.directTotalFen && row.teamTotalFen === snapshot.teamTotalFen;
  const initialized = await transact(db, async (tx) => {
    // Both TEAM lanes write the same fenced week before creating any batch.
    // A concurrent transaction therefore conflicts instead of racing.
    const fenceId = `V3_RECEIPT_WEEK:${settlementDate}`;
    const fence = await find(tx, "v3ReceiptWeeks", fenceId);
    if (!fence || fence.domain !== "V3" || fence.week !== settlementDate || fence.status !== "CLOSED"
      || fence.boundaryCount !== 0 || fence.revision !== snapshot.fenceRevision || !(fence.closedAt instanceof Date)
      || !(snapshot.fenceClosedAt instanceof Date) || fence.closedAt.getTime() !== snapshot.fenceClosedAt.getTime()) fail("V3_WEEK_RECEIPTS_NOT_FENCED");
    if ((fence.teamIndependentPosted !== undefined && typeof fence.teamIndependentPosted !== "boolean")
      || (fence.teamMainStarted !== undefined && fence.teamMainStarted !== true)) fail("V3_WEEK_STAGE_CONFLICT");
    if (!fence.teamMainStarted) await tx.collection("v3ReceiptWeeks").doc(fenceId).update({ data: { teamMainStarted: true } });
    const existing = await find(tx, "v3SimulatedWeeklyRuns", runId);
    if (existing) {
      if (!sameRun(existing)) fail("V3_WEEK_STAGE_CONFLICT");
      const next = existing.stageNextIndex === undefined ? 0 : existing.stageNextIndex;
      if (!Number.isSafeInteger(next) || next < 0 || next > snapshot.items.length) fail("V3_WEEK_STAGE_CONFLICT");
      return { next };
    }
    await tx.collection("v3SimulatedWeeklyRuns").add({ data: { _id: runId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
      settlementDate, status: "PREPARING", snapshotVerified: false, snapshotDigest: snapshot.snapshotDigest,
      eventCount: snapshot.eventCount, directCount: snapshot.directCount, teamCount: snapshot.teamCount,
      directTotalFen: snapshot.directTotalFen, teamTotalFen: snapshot.teamTotalFen, itemCount: snapshot.items.length,
      stageNextIndex: 0, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
    return { next: 0 };
  });
  let next = initialized.next;
  let processed = 0;
  while (next < snapshot.items.length && processed < maxItems) {
    const step = await transact(db, async (tx) => {
      const run = await find(tx, "v3SimulatedWeeklyRuns", runId);
      if (!sameRun(run)) fail("V3_WEEK_STAGE_CONFLICT");
      const index = run.stageNextIndex === undefined ? 0 : run.stageNextIndex;
      if (!Number.isSafeInteger(index) || index < 0 || index > snapshot.items.length) fail("V3_WEEK_STAGE_CONFLICT");
      if (index === snapshot.items.length) return { next: index };
      const item = snapshot.items[index], hash = itemHash(item, snapshot.snapshotDigest);
      const id = `V3_SIM_WEEK_ITEM:${settlementDate}:${index}`;
      const existing = await find(tx, "v3SimulatedWeeklyItems", id);
      if (existing) {
        if (existing.domain !== "V3" || existing.fundDomain !== "TEST_SIMULATION" || existing.isTestData !== true
          || existing.runId !== runId || existing.index !== index || existing.status !== "PREPARING"
          || existing.itemHash !== hash || itemHash(existing, snapshot.snapshotDigest) !== hash) fail("V3_WEEK_STAGE_CONFLICT");
      } else {
        await tx.collection("v3SimulatedWeeklyItems").add({ data: Object.assign({}, item, { _id: id, domain: "V3",
          fundDomain: "TEST_SIMULATION", isTestData: true, runId, index, status: "PREPARING", itemHash: hash, createdAt: db.serverDate() }) });
      }
      await tx.collection("v3SimulatedWeeklyRuns").doc(runId).update({ data: { stageNextIndex: index + 1, updatedAt: db.serverDate() } });
      return { next: index + 1 };
    });
    next = step.next;
    processed++;
  }
  return { runId, status: "PREPARING", itemCount: snapshot.items.length, snapshotDigest: snapshot.snapshotDigest,
    stagedComplete: next === snapshot.items.length, processed };
}
module.exports = { stageSimulatedWeek, itemHash };
