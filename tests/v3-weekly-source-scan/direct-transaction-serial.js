const assert = require("assert");
const { fixture, database } = require("./run");
const { runDirectWeek } = require("../../cloudfunctions/shared/v3-weekly-direct-coordinator");

async function main() {
  const state = fixture();
  state.v3SimulatedDirectWeeklyRuns = [];
  state.v3SimulatedDirectWeeklyItems = [];
  state.v3SimulatedWeeklyPosted = [];
  const db = database(state), runTransaction = db.runTransaction.bind(db);
  db.runTransaction = (callback) => runTransaction((tx) => {
    let active = false;
    return callback({ collection(name) {
      const q = tx.collection(name), get = q.get;
      q.get = async () => {
        if (active) throw new Error("CONCURRENT_TRANSACTION_READ");
        active = true;
        try { await new Promise((resolve) => setImmediate(resolve)); return await get(); }
        finally { active = false; }
      };
      return q;
    } });
  });
  const args = { db, settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"),
    runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" }, maxItems: 1 };
  assert.strictEqual((await runDirectWeek(args)).reason, "MORE_WORK");
  assert.strictEqual((await runDirectWeek(args)).completed, true);
  assert.strictEqual((await runDirectWeek(args)).reason, "ALREADY_COMPLETE");
  assert.strictEqual(state.v3SimulatedWeeklyPosted.length, 1);
  console.log("DIRECT transactions use serial reads");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
