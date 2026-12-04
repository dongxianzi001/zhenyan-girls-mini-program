// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { previewReadyTeams } = require("./v3-weekly-team-ready-preview");
const { stageReadyTeamEvent, verifyReadyTeamEvent, postReadyTeamEvent } = require("./v3-weekly-team-ready-stage");
const { postSimulatedPeer } = require("./v3-simulated-peer-post");
const { validReadyTeamPosting } = require("./v3-weekly-team-ready-proof");
const { runTransactionWithRetry } = require("./transaction-retry");
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, collection, id) { return (await db.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null; }

// Internal TEST worker only; caller supplies a trusted clock and timer context.
// Each event's progress is resumable; simulated PEER never credits a wallet.
async function processReadyTeamBatch({ db, settlementDate, now = new Date(), runtimeContext = {}, maxEvents = 5 }) {
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1 || maxEvents > 20) fail("V3_TEAM_BATCH_INVALID");
  const snapshot = await previewReadyTeams({ db, settlementDate, now, runtimeContext });
  let processed = 0;
  const peerErrors = [];
  for (const ready of snapshot.readyEvents) {
    if (processed >= maxEvents) break;
    const runId = `V3_SIM_TEAM_EVENT:${settlementDate}:${ready.eventId}`;
    let run = await find(db, "v3SimulatedTeamEventRuns", runId);
    if (run && run.status === "SIMULATION_COMPLETE" && run.peerNextIndex === run.itemCount) {
      if (run.domain !== "V3" || run.fundDomain !== "TEST_SIMULATION" || run.isTestData !== true
        || run.snapshotVerified !== true || run.eventId !== ready.eventId || run.settlementDate !== settlementDate
        || run.eventDigest !== ready.eventDigest || !Number.isSafeInteger(run.itemCount) || run.itemCount < 0 || run.itemCount > 3
        || run.nextIndex !== run.itemCount || !Array.isArray(run.itemHashes) || run.itemHashes.length !== run.itemCount) fail("V3_TEAM_PEER_PROGRESS_INVALID");
      continue;
    }
    if (!run) await stageReadyTeamEvent({ db, settlementDate, eventId: ready.eventId, now, runtimeContext });
    run = await find(db, "v3SimulatedTeamEventRuns", runId);
    if (run && run.status === "PREPARING") await verifyReadyTeamEvent({ db, settlementDate, eventId: ready.eventId, now, runtimeContext });
    await postReadyTeamEvent({ db, settlementDate, eventId: ready.eventId, now, runtimeContext });
    run = await find(db, "v3SimulatedTeamEventRuns", runId);
    if (!run || run.status !== "SIMULATION_COMPLETE" || !Number.isSafeInteger(run.itemCount)
      || !Number.isSafeInteger(run.peerNextIndex) || run.peerNextIndex < 0 || run.peerNextIndex > run.itemCount) fail("V3_TEAM_PEER_PROGRESS_INVALID");
    let deferred = false;
    while (run.peerNextIndex < run.itemCount) {
      const index = run.peerNextIndex, itemId = `${runId}:${index}`;
      const item = await find(db, "v3SimulatedTeamEventItems", itemId);
      if (!item || typeof item.rewardId !== "string") fail("V3_TEAM_PEER_PROGRESS_INVALID");
      const postedId = `V3_SIM_WEEK_POSTED:${item.rewardId}`;
      try { await postSimulatedPeer({ db, postedId, runtimeContext }); }
      catch (error) {
        if (!error || error.code !== "V3_PEER_MANUAL_CROSS_PERIOD_UNRESOLVED") throw error;
        peerErrors.push({ eventId: ready.eventId, code: error.code }); deferred = true; break;
      }
      await runTransactionWithRetry(db, async (tx) => {
        const current = await find(tx, "v3SimulatedTeamEventRuns", runId);
        const currentItem = await find(tx, "v3SimulatedTeamEventItems", itemId);
        const posted = await find(tx, "v3SimulatedWeeklyPosted", postedId);
        if (!validReadyTeamPosting({ posted, run: current, item: currentItem, settlementDate })
          || !Number.isSafeInteger(current.peerNextIndex) || current.peerNextIndex < index || current.peerNextIndex > current.itemCount) fail("V3_TEAM_PEER_PROGRESS_INVALID");
        if (current.peerNextIndex === index) await tx.collection("v3SimulatedTeamEventRuns").doc(runId)
          .update({ data: { peerNextIndex: index + 1, updatedAt: db.serverDate() } });
      }, { step: "v3-team-event-peer-progress" });
      run = await find(db, "v3SimulatedTeamEventRuns", runId);
    }
    processed++;
    if (deferred) continue;
  }
  return { processed, peerErrors, deferredEventCount: snapshot.deferredEventIds.length, status: "TEST_SIMULATION" };
}
module.exports = { processReadyTeamBatch };
