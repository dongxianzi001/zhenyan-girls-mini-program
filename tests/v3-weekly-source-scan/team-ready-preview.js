const assert = require("assert");
const Module = require("module");
const { fixture, database } = require("./run");
const original = Module.prototype.require;
let previewReadyTeams, stageReadyTeamEvent, verifyReadyTeamEvent, postReadyTeamEvent, runSimulatedWeek, previewSimulatedPeer, postSimulatedPeer, processReadyTeamBatch;
try {
  Module.prototype.require = function (name) {
    if (name === "./v3-grade-history") return { resolveV3GradesAt: async ({ memberIds }) => memberIds.map((memberId) => ({ memberId,
      level: ["V3_MEMBER:p", "V3_MEMBER:b2", "V3_MEMBER:parent"].includes(memberId) ? "CITY" : "MEMBER",
      effectiveAt: new Date("2026-10-01T00:00:00Z"), source: "AUTO", appliedManualEffectiveDates: [] })) };
    return original.apply(this, arguments);
  };
  ({ previewReadyTeams } = require("../../cloudfunctions/shared/v3-weekly-team-ready-preview"));
  ({ stageReadyTeamEvent, verifyReadyTeamEvent, postReadyTeamEvent } = require("../../cloudfunctions/shared/v3-weekly-team-ready-stage"));
  ({ runSimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-simulated-coordinator"));
  ({ previewSimulatedPeer } = require("../../cloudfunctions/shared/v3-simulated-peer-preview"));
  ({ postSimulatedPeer } = require("../../cloudfunctions/shared/v3-simulated-peer-post"));
  ({ processReadyTeamBatch } = require("../../cloudfunctions/shared/v3-weekly-team-ready-coordinator"));
} finally { Module.prototype.require = original; }

async function main() {
  const state = fixture(), other = fixture();
  const oldEvent = "ORDER_RECEIVED:o", nextEvent = "ORDER_RECEIVED:o2";
  other.v3EconomicEvents[0]._id = nextEvent; other.v3EconomicEvents[0].orderId = "o2";
  other.v3EconomicEvents[0].buyerMemberId = "V3_MEMBER:b2";
  other.v3EconomicEvents[0].ancestorMemberIds = ["V3_MEMBER:q", "V3_MEMBER:p"];
  other.orders[0]._id = "o2";
  other.orders[0].buyerMemberId = "V3_MEMBER:b2";
  for (const task of other.v3EconomicTasks) { task._id = task._id.replace(oldEvent, nextEvent); task.eventId = nextEvent; }
  other.v3EconomicTasks[1].status = "PENDING";
  other.v3EconomicTasks[1].lastErrorCode = "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED";
  for (const name of ["v3SimulatedDirectSources", "v3SimulatedDirectRewards"]) {
    const row = other[name][0]; row._id = row._id.replace(oldEvent, nextEvent); row.eventId = nextEvent;
    row.beneficiaryMemberId = "V3_MEMBER:q";
    if (row.orderId) row.orderId = "o2";
  }
  for (const name of ["v3EconomicEvents", "orders", "v3EconomicTasks", "v3SimulatedDirectSources", "v3SimulatedDirectRewards"]) state[name].push(...other[name]);
  state.v3ReceiptWeeks[0].revision = 2;
  state.v3SimulatedTeamEventRuns = []; state.v3SimulatedTeamEventItems = [];
  state.v3SimulatedWeeklyPosted = [];
  state.v3SimulatedWeeklyRuns = [];
  const before = structuredClone(state), args = { db: database(state), settlementDate: "2026-10-28",
    now: new Date("2026-10-28T00:00:00Z"), runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" } };
  const result = await previewReadyTeams(args);
  assert.deepStrictEqual(result.deferredEventIds, [nextEvent]);
  assert.strictEqual(result.items.length, 1);
  assert.strictEqual(result.items[0].amountFen, 2250);
  assert.strictEqual(result.totalFen, 2250);
  assert.match(result.snapshotDigest, /^[a-f0-9]{64}$/);
  assert.match(result.readyEvents[0].eventDigest, /^[a-f0-9]{64}$/);
  assert.strictEqual(result.readyEvents[0].itemCount, 1);
  assert.strictEqual((await previewReadyTeams(args)).snapshotDigest, result.snapshotDigest);
  assert.deepStrictEqual(state, before);
  const automated = structuredClone(state);
  automated.v3EconomicMembers = [{ _id: "V3_MEMBER:p", domain: "V3", referrerMemberId: "V3_MEMBER:parent" }];
  automated.v3ReferralRelations = [{ _id: "V3_RELATION:V3_MEMBER:p", domain: "V3", memberId: "V3_MEMBER:p",
    referrerMemberId: "V3_MEMBER:parent", boundAt: new Date("2026-10-01T00:00:00Z") }];
  automated.v3SimulatedPeerRewards = []; automated.wallets = [{ _id: "history", availableFen: 123 }];
  const autoArgs = { ...args, db: database(automated), maxEvents: 1 };
  assert.strictEqual((await processReadyTeamBatch(autoArgs)).processed, 1);
  assert.strictEqual(automated.v3SimulatedTeamEventRuns[0].peerNextIndex, 1);
  assert.strictEqual(automated.v3SimulatedWeeklyPosted.length, 1);
  assert.strictEqual(automated.v3SimulatedPeerRewards.length, 1);
  assert.strictEqual(automated.v3SimulatedPeerRewards[0].amountFen, 1125);
  assert.strictEqual((await processReadyTeamBatch(autoArgs)).processed, 0);
  assert.strictEqual(automated.v3SimulatedWeeklyPosted.length, 1);
  assert.strictEqual(automated.v3SimulatedPeerRewards.length, 1);
  assert.deepStrictEqual(automated.wallets, [{ _id: "history", availableFen: 123 }]);
  const serialDb = database(automated), serialTransaction = serialDb.runTransaction.bind(serialDb);
  serialDb.runTransaction = (callback) => serialTransaction((tx) => {
    let active = false;
    return callback({ collection(name) {
      const collection = tx.collection(name), get = collection.get;
      collection.get = async () => {
        if (active) throw new Error("CONCURRENT_TRANSACTION_READ");
        active = true;
        try { await new Promise((resolve) => setImmediate(resolve)); return await get(); }
        finally { active = false; }
      };
      return collection;
    } });
  });
  assert.strictEqual((await postSimulatedPeer({ ...args, db: serialDb, postedId: automated.v3SimulatedWeeklyPosted[0]._id })).created, false);
  const retryState = structuredClone(state);
  retryState.v3EconomicMembers = structuredClone(automated.v3EconomicMembers);
  retryState.v3ReferralRelations = structuredClone(automated.v3ReferralRelations);
  retryState.v3SimulatedPeerRewards = [];
  const retryDb = database(retryState), runTransaction = retryDb.runTransaction.bind(retryDb);
  let failProgress = true;
  retryDb.runTransaction = (callback) => runTransaction((tx) => callback({ collection(name) {
    const collection = tx.collection(name), doc = collection.doc;
    collection.doc = (id) => { const ref = doc(id), update = ref.update;
      ref.update = async (request) => {
        if (failProgress && name === "v3SimulatedTeamEventRuns" && request.data.peerNextIndex === 1) {
          failProgress = false; throw new Error("SIMULATED_PROGRESS_FAILURE");
        }
        return update(request);
      };
      return ref;
    };
    return collection;
  } }));
  const retryArgs = { ...args, db: retryDb, maxEvents: 1 };
  await assert.rejects(processReadyTeamBatch(retryArgs), /SIMULATED_PROGRESS_FAILURE/);
  assert.strictEqual(retryState.v3SimulatedPeerRewards.length, 1);
  assert.strictEqual(retryState.v3SimulatedTeamEventRuns[0].peerNextIndex, 0);
  await processReadyTeamBatch(retryArgs);
  assert.strictEqual(retryState.v3SimulatedTeamEventRuns[0].peerNextIndex, 1);
  assert.strictEqual(retryState.v3SimulatedWeeklyPosted.length, 1);
  assert.strictEqual(retryState.v3SimulatedPeerRewards.length, 1);
  state.v3EconomicEvents[0].performanceConfigSnapshot.teamPerformanceEligible = false;
  state.orders[0].performanceConfigSnapshot.teamPerformanceEligible = false;
  state.v3SimulatedMarketSources[0].recipients = [];
  await assert.rejects(previewReadyTeams(args), { code: "V3_WEEK_ORDER_INVALID" });
  state.v3EconomicEvents[0].performanceConfigSnapshot.teamPerformanceEligible = true;
  state.orders[0].performanceConfigSnapshot.teamPerformanceEligible = true;
  state.v3SimulatedMarketSources[0].recipients = [{ memberId: "V3_MEMBER:p", level: "CITY" }];
  const raceDb = database(state), originalTransaction = raceDb.runTransaction.bind(raceDb);
  raceDb.runTransaction = (callback) => {
    const order = state.orders.find((row) => row._id === "o");
    order.payAmountFen--;
    return originalTransaction(callback).finally(() => { order.payAmountFen++; });
  };
  await assert.rejects(stageReadyTeamEvent({ ...args, db: raceDb, eventId: oldEvent }), { code: "V3_WEEK_DIRECT_INVALID" });
  assert.strictEqual(state.v3SimulatedTeamEventRuns.length, 0);
  await assert.rejects(stageReadyTeamEvent({ ...args, eventId: nextEvent }), { code: "V3_TEAM_EVENT_NOT_READY" });
  await assert.rejects(verifyReadyTeamEvent({ ...args, eventId: oldEvent }), { code: "V3_TEAM_EVENT_NOT_STAGED" });
  const staged = await stageReadyTeamEvent({ ...args, eventId: oldEvent });
  assert.strictEqual(staged.staged, true);
  assert.strictEqual(state.v3SimulatedTeamEventRuns[0].status, "PREPARING");
  assert.strictEqual(state.v3SimulatedTeamEventRuns[0].snapshotVerified, false);
  assert.strictEqual(state.v3SimulatedTeamEventItems.length, 1);
  assert.strictEqual((await stageReadyTeamEvent({ ...args, eventId: oldEvent })).reason, "ALREADY_STAGED");
  await assert.rejects(postReadyTeamEvent({ ...args, eventId: oldEvent }), { code: "V3_TEAM_EVENT_NOT_VERIFIED" });
  state.v3SimulatedTeamEventItems[0].amountFen++;
  await assert.rejects(stageReadyTeamEvent({ ...args, eventId: oldEvent }), { code: "V3_TEAM_EVENT_STAGE_CONFLICT" });
  await assert.rejects(verifyReadyTeamEvent({ ...args, eventId: oldEvent }), { code: "V3_TEAM_EVENT_STAGE_CONFLICT" });
  state.v3SimulatedTeamEventItems[0].amountFen--;
  assert.strictEqual((await verifyReadyTeamEvent({ ...args, eventId: oldEvent })).verified, true);
  assert.strictEqual(state.v3SimulatedTeamEventRuns[0].snapshotVerified, true);
  assert.strictEqual(state.v3SimulatedTeamEventRuns[0].status, "VERIFIED");
  assert.strictEqual(state.v3SimulatedTeamEventRuns[0].nextIndex, 0);
  assert.strictEqual((await verifyReadyTeamEvent({ ...args, eventId: oldEvent })).reason, "ALREADY_VERIFIED");
  state.v3SimulatedWeeklyRuns.push({ _id: `V3_SIM_WEEK:${args.settlementDate}`, status: "PREPARING" });
  await assert.rejects(postReadyTeamEvent({ ...args, eventId: oldEvent }), { code: "V3_TEAM_LEGACY_BATCH_EXISTS" });
  state.v3SimulatedWeeklyRuns.pop();
  state.v3ReceiptWeeks[0].teamMainStarted = true;
  await assert.rejects(postReadyTeamEvent({ ...args, eventId: oldEvent }), { code: "V3_TEAM_LEGACY_BATCH_EXISTS" });
  delete state.v3ReceiptWeeks[0].teamMainStarted;
  state.v3SimulatedWeeklyPosted.push({ _id: `V3_SIM_WEEK_POSTED:${state.v3SimulatedTeamEventItems[0].rewardId}`, fundDomain: "FORMAL" });
  await assert.rejects(postReadyTeamEvent({ ...args, eventId: oldEvent }), { code: "V3_TEAM_EVENT_POST_CONFLICT" });
  state.v3SimulatedWeeklyPosted.pop();
  assert.strictEqual((await postReadyTeamEvent({ ...args, eventId: oldEvent })).posted, true);
  assert.strictEqual(state.v3SimulatedTeamEventRuns[0].status, "SIMULATION_COMPLETE");
  assert.strictEqual(state.v3SimulatedWeeklyPosted.length, 1);
  assert.strictEqual(state.v3SimulatedWeeklyPosted[0].fundDomain, "TEST_SIMULATION");
  assert.strictEqual(state.v3ReceiptWeeks[0].teamIndependentPosted, true);
  assert.strictEqual((await postReadyTeamEvent({ ...args, eventId: oldEvent })).reason, "ALREADY_COMPLETE");
  assert.strictEqual(state.v3SimulatedWeeklyPosted.length, 1);
  state.v3EconomicMembers = [{ _id: "V3_MEMBER:p", domain: "V3", referrerMemberId: "V3_MEMBER:parent" }];
  state.v3ReferralRelations = [{ _id: "V3_RELATION:V3_MEMBER:p", domain: "V3", memberId: "V3_MEMBER:p",
    referrerMemberId: "V3_MEMBER:parent", boundAt: new Date("2026-10-01T00:00:00Z") }];
  state.v3SimulatedPeerRewards = [];
  const postedId = state.v3SimulatedWeeklyPosted[0]._id;
  const peer = await previewSimulatedPeer({ ...args, postedId });
  assert.strictEqual(peer.eligible, true);
  assert.strictEqual(peer.amountFen, 1125);
  assert.strictEqual((await postSimulatedPeer({ ...args, postedId })).created, true);
  assert.strictEqual((await postSimulatedPeer({ ...args, postedId })).created, false);
  assert.strictEqual(state.v3SimulatedPeerRewards.length, 1);
  assert.strictEqual(state.v3SimulatedPeerRewards[0].fundDomain, "TEST_SIMULATION");
  state.v3SimulatedTeamEventItems[0].amountFen++;
  await assert.rejects(previewSimulatedPeer({ ...args, postedId }), { code: "V3_PEER_SOURCE_INVALID" });
  state.v3SimulatedTeamEventItems[0].amountFen--;
  state.v3EconomicTasks.find((task) => task._id.includes(`MARKET_SIMULATION:${nextEvent}`)).lastErrorCode = "OTHER_ERROR";
  await assert.rejects(previewReadyTeams(args), { code: "V3_WEEK_TASK_INCOMPLETE" });
  state.v3EconomicTasks.find((task) => task._id.includes(`MARKET_SIMULATION:${nextEvent}`)).lastErrorCode = "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED";
  state.v3EconomicEvents.find((event) => event._id === nextEvent).buyerMemberId = "V3_MEMBER:b";
  state.orders.find((order) => order._id === "o2").buyerMemberId = "V3_MEMBER:b";
  await assert.rejects(previewReadyTeams(args), { code: "V3_WEEK_TASK_INCOMPLETE" });
  state.v3EconomicEvents.find((event) => event._id === nextEvent).buyerMemberId = "V3_MEMBER:b2";
  state.orders.find((order) => order._id === "o2").buyerMemberId = "V3_MEMBER:b2";
  state.v3SimulatedTeamRewards[0].fundDomain = "FORMAL";
  await assert.rejects(previewReadyTeams(args), { code: "V3_WEEK_TEAM_INVALID" });
  await assert.rejects(previewReadyTeams({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  state.v3SimulatedTeamRewards[0].fundDomain = "TEST_SIMULATION";
  // Simulate a later, separately verified policy/source resolution. The
  // already-posted ready event must be reused, not posted a second time.
  state.v3EconomicEvents.find((event) => event._id === nextEvent).buyerMemberId = "V3_MEMBER:b";
  state.orders.find((order) => order._id === "o2").buyerMemberId = "V3_MEMBER:b";
  state.v3EconomicTasks.find((task) => task._id.includes(`MARKET_SIMULATION:${nextEvent}`)).status = "DONE";
  const nextMarket = structuredClone(state.v3SimulatedMarketSources[0]);
  nextMarket._id = nextMarket._id.replace(oldEvent, nextEvent); nextMarket.eventId = nextEvent; nextMarket.orderId = "o2";
  state.v3SimulatedMarketSources.push(nextMarket);
  const nextTeam = structuredClone(state.v3SimulatedTeamRewards[0]);
  nextTeam._id = nextTeam._id.replace(oldEvent, nextEvent); nextTeam.eventId = nextEvent; nextTeam.orderId = "o2";
  state.v3SimulatedTeamRewards.push(nextTeam);
  state.v3SimulatedWeeklyItems = []; state.wallets = [{ _id: "history", availableFen: 123 }];
  let completed;
  for (let i = 0; i < 10; i++) { completed = await runSimulatedWeek({ ...args, maxItems: 10 }); if (completed.completed) break; }
  assert.strictEqual(completed.completed, true);
  assert.strictEqual(state.v3SimulatedWeeklyPosted.filter((row) => row.type === "TEAM" && row.eventId === oldEvent).length, 1);
  assert.strictEqual(state.v3SimulatedWeeklyPosted.filter((row) => row.type === "TEAM").length, 2);
  assert.strictEqual(state.v3SimulatedWeeklyPosted.filter((row) => row.type === "DIRECT").length, 2);
  assert.strictEqual((await postSimulatedPeer({ ...args, postedId })).created, false);
  assert.deepStrictEqual(state.wallets, [{ _id: "history", availableFen: 123 }]);
  state.v3SimulatedTeamEventItems[0].amountFen++;
  await assert.rejects(runSimulatedWeek(args), { code: "V3_WEEK_AUDIT_INCONSISTENT" });
  console.log("Ready TEAM sources remain visible beside a deferred event");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
