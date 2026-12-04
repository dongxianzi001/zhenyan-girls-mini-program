const assert = require("assert");
const { fixture, database } = require("./run");
const { scanSimulatedWeek } = require("../../cloudfunctions/shared/v3-weekly-source-scan");
function instrument(serial, state = fixture()) {
  const db = database(state), original = db.collection;
  let active = 0, peak = 0, previous = Promise.resolve();
  db.collection = (name) => {
    const query = original(name), get = query.get.bind(query);
    query.get = () => {
      const run = async () => {
        active++; peak = Math.max(peak, active);
        try { await new Promise((resolve) => setImmediate(resolve)); return await get(); }
        finally { active--; }
      };
      if (!serial) return run();
      const result = previous.then(run); previous = result.catch(() => {}); return result;
    };
    return query;
  };
  return { db, peak: () => peak };
}
async function main() {
  const args = { settlementDate: "2026-10-28", now: new Date("2026-10-28T00:00:00Z"), runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" } };
  const parallel = instrument(false), serial = instrument(true);
  const first = await scanSimulatedWeek({ ...args, db: parallel.db });
  const second = await scanSimulatedWeek({ ...args, db: serial.db });
  assert.deepStrictEqual(first, second);
  assert.ok(parallel.peak() >= 5 && parallel.peak() <= 5);
  assert.strictEqual(serial.peak(), 1);
  const failed = database(fixture()), original = failed.collection;
  failed.collection = (name) => {
    const query = original(name);
    if (name === "v3SimulatedDirectSources") query.get = async () => { throw new Error("read failed"); };
    return query;
  };
  await assert.rejects(scanSimulatedWeek({ ...args, db: failed }), /read failed/);
  const multiple = fixture();
  for (const name of ["v3EconomicEvents", "orders", "v3EconomicTasks", "v3SimulatedDirectSources", "v3SimulatedDirectRewards", "v3SimulatedMarketSources", "v3SimulatedTeamRewards"]) {
    const initial = structuredClone(multiple[name]);
    for (let i = 1; i <= 4; i++) for (const row of initial) {
      const clone = structuredClone(row);
      for (const key of ["_id", "eventId", "orderId"]) if (typeof clone[key] === "string") {
        clone[key] = clone[key] === "o" ? `o${i}` : clone[key].replaceAll("ORDER_RECEIVED:o", `ORDER_RECEIVED:o${i}`);
      }
      multiple[name].push(clone);
    }
  }
  multiple.v3ReceiptWeeks[0].revision = 5;
  const a = instrument(false, structuredClone(multiple)), b = instrument(true, structuredClone(multiple));
  const resultA = await scanSimulatedWeek({ ...args, db: a.db });
  const resultB = await scanSimulatedWeek({ ...args, db: b.db });
  assert.deepStrictEqual(resultA, resultB);
  assert.strictEqual(resultA.eventCount, 5);
  assert.ok(a.peak() > 5 && a.peak() <= 10);
  multiple.v3EconomicTasks = multiple.v3EconomicTasks.filter((item) => item._id !== "V3_TASK:DIRECT_SIMULATION:ORDER_RECEIVED:o4");
  await assert.rejects(scanSimulatedWeek({ ...args, db: instrument(false, multiple).db }), { code: "V3_WEEK_TASK_INCOMPLETE" });
  console.log("Weekly scan uses bounded parallel reads without changing its snapshot");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
