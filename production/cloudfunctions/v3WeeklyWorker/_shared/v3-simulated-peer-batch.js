// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { itemHash } = require("./v3-weekly-snapshot-stage");
const { postSimulatedPeer } = require("./v3-simulated-peer-post");

function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }
function validRun(run, week) {
  return run && run._id === `V3_SIM_WEEK:${week}` && run.domain === "V3" && run.fundDomain === "TEST_SIMULATION"
    && run.isTestData === true && run.status === "SIMULATION_COMPLETE" && run.settlementDate === week
    && run.snapshotVerified === true && /^[a-f0-9]{64}$/.test(run.snapshotDigest || "")
    && Number.isSafeInteger(run.itemCount) && run.itemCount >= 0 && run.itemCount <= 5000 && run.nextIndex === run.itemCount
    && Array.isArray(run.itemHashes) && run.itemHashes.length === run.itemCount;
}
function validProgress(p, run) {
  return p && p.domain === "V3" && p.fundDomain === "TEST_SIMULATION" && p.isTestData === true
    && p.runId === run._id && p.snapshotDigest === run.snapshotDigest && p.itemCount === run.itemCount
    && Number.isSafeInteger(p.nextIndex) && p.nextIndex >= 0 && p.nextIndex <= p.itemCount
    && p.status === (p.nextIndex === p.itemCount ? "COMPLETE" : "PROCESSING");
}

async function processSimulatedPeerBatch({ db, settlementDate, runtimeContext = {}, maxItems = 10 }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(settlementDate || "") || !Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 100) fail("V3_PEER_BATCH_INVALID");
  const runId = `V3_SIM_WEEK:${settlementDate}`, progressId = `V3_SIM_PEER_PROGRESS:${settlementDate}`;
  const initialize = async (tx) => {
    const run = await find(tx, "v3SimulatedWeeklyRuns", runId);
    if (!validRun(run, settlementDate)) fail("V3_PEER_SOURCE_INVALID");
    const existing = await find(tx, "v3SimulatedPeerProgress", progressId);
    if (existing) { if (!validProgress(existing, run)) fail("V3_PEER_PROGRESS_INVALID"); return; }
    await tx.collection("v3SimulatedPeerProgress").add({ data: { _id: progressId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
      runId, snapshotDigest: run.snapshotDigest, itemCount: run.itemCount, nextIndex: 0, status: run.itemCount ? "PROCESSING" : "COMPLETE", createdAt: db.serverDate(), updatedAt: db.serverDate() } });
  };
  try { await runTransactionWithRetry(db, initialize, { step: "v3-simulated-peer-init" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    await runTransactionWithRetry(db, initialize, { step: "v3-simulated-peer-init-recheck" });
  }
  let processed = 0;
  while (processed < maxItems) {
    const [run, progress] = await Promise.all([find(db, "v3SimulatedWeeklyRuns", runId), find(db, "v3SimulatedPeerProgress", progressId)]);
    if (!validRun(run, settlementDate) || !validProgress(progress, run)) fail("V3_PEER_PROGRESS_INVALID");
    if (progress.status === "COMPLETE") return { completed: true, processed };
    const index = progress.nextIndex;
    const item = await find(db, "v3SimulatedWeeklyItems", `V3_SIM_WEEK_ITEM:${settlementDate}:${index}`);
    if (!item || item.domain !== "V3" || item.fundDomain !== "TEST_SIMULATION" || item.isTestData !== true
      || item.runId !== runId || item.index !== index || !["DIRECT", "TEAM"].includes(item.type)
      || item.itemHash !== run.itemHashes[index] || itemHash(item, run.snapshotDigest) !== item.itemHash) fail("V3_PEER_SOURCE_INVALID");
    if (item.type === "TEAM") await postSimulatedPeer({ db, postedId: `V3_SIM_WEEK_POSTED:${item.rewardId}`, runtimeContext });
    await runTransactionWithRetry(db, async (tx) => {
      const latestRun = await find(tx, "v3SimulatedWeeklyRuns", runId);
      const latest = await find(tx, "v3SimulatedPeerProgress", progressId);
      if (!validRun(latestRun, settlementDate) || !validProgress(latest, latestRun) || latestRun.snapshotDigest !== run.snapshotDigest
        || latestRun.itemHashes[index] !== item.itemHash) fail("V3_PEER_PROGRESS_INVALID");
      if (latest.nextIndex > index) return;
      if (latest.nextIndex !== index) fail("V3_PEER_PROGRESS_INVALID");
      const next = index + 1;
      await tx.collection("v3SimulatedPeerProgress").doc(progressId).update({ data: { nextIndex: next, status: next === latest.itemCount ? "COMPLETE" : "PROCESSING", updatedAt: db.serverDate() } });
    }, { step: "v3-simulated-peer-advance" });
    processed++;
  }
  const latest = await find(db, "v3SimulatedPeerProgress", progressId);
  return { completed: latest && latest.status === "COMPLETE", processed };
}
module.exports = { processSimulatedPeerBatch };
