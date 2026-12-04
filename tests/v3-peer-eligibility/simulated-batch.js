const assert = require("assert");
const Module = require("module");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const week = "2026-11-04", runId = `V3_SIM_WEEK:${week}`, digest = "a".repeat(64);
const common = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true };
const rows = {
  v3SimulatedWeeklyRuns: [{ ...common, _id: runId, status: "SIMULATION_COMPLETE", settlementDate: week, snapshotVerified: true, snapshotDigest: digest, itemCount: 2, nextIndex: 2, itemHashes: ["h0", "h1"] }],
  v3SimulatedWeeklyItems: [
    { ...common, _id: `V3_SIM_WEEK_ITEM:${week}:0`, runId, index: 0, type: "DIRECT", itemHash: "h0" },
    { ...common, _id: `V3_SIM_WEEK_ITEM:${week}:1`, runId, index: 1, type: "TEAM", rewardId: "V3_SIM_TEAM:source", itemHash: "h1" }
  ],
  v3SimulatedPeerProgress: []
};
const posted = []; let failPeer = false;
const db = { serverDate: () => new Date(), async runTransaction(fn) { return fn(this); }, collection(name) {
  if (!rows[name]) throw Error(`unexpected collection ${name}`);
  return {
    where({ _id }) { return { limit() { return { async get() { return { data: rows[name].filter((row) => row._id === _id).map((row) => ({ ...row })) }; } }; } }; },
    async add({ data }) { rows[name].push({ ...data }); },
    doc(id) { return { async update({ data }) { Object.assign(rows[name].find((row) => row._id === id), data); } }; }
  };
} };
const original = Module.prototype.require; let run;
try {
  Module.prototype.require = function (name) {
    if (name === "./v3-weekly-snapshot-stage") return { itemHash: (item) => item.itemHash };
    if (name === "./v3-simulated-peer-post") return { postSimulatedPeer: async ({ postedId }) => { if (failPeer) throw Object.assign(Error("pending"), { code: "V3_PEER_MANUAL_CROSS_PERIOD_UNRESOLVED" }); posted.push(postedId); } };
    return original.apply(this, arguments);
  };
  run = require("../../cloudfunctions/shared/v3-simulated-peer-batch").processSimulatedPeerBatch;
} finally { Module.prototype.require = original; }
async function main() {
  const args = { db, settlementDate: week, runtimeContext: ctx, maxItems: 1 };
  await assert.rejects(run({ ...args, runtimeContext: { namespace: "other" } }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  assert.strictEqual((await run(args)).completed, false);
  assert.strictEqual(rows.v3SimulatedPeerProgress[0].nextIndex, 1);
  failPeer = true;
  await assert.rejects(run(args), { code: "V3_PEER_MANUAL_CROSS_PERIOD_UNRESOLVED" });
  assert.strictEqual(rows.v3SimulatedPeerProgress[0].nextIndex, 1);
  failPeer = false;
  assert.strictEqual((await run(args)).completed, true);
  assert.deepStrictEqual(posted, ["V3_SIM_WEEK_POSTED:V3_SIM_TEAM:source"]);
  assert.strictEqual((await run(args)).processed, 0);
  assert.strictEqual(posted.length, 1);
  console.log("Peer batches resume after failure and preserve simulation isolation");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
