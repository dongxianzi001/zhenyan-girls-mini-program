const assert = require("assert");
const { fixture, database } = require("./run");
const { scanEvents } = require("../../cloudfunctions/shared/v3-weekly-source-scan");

async function main() {
  const state = fixture();
  const receivedAt = new Date("2026-10-27T13:00:00Z");
  state.v3EconomicEvents = Array.from({ length: 5000 }, (_, index) => ({
    _id: `ORDER_RECEIVED:limit-${String(index).padStart(5, "0")}`, domain: "V3", receivedAt
  }));
  const db = database(state);
  const period = { start: new Date("2026-10-20T14:00:00Z"), end: new Date("2026-10-27T14:00:00Z") };
  assert.strictEqual((await scanEvents(db, period)).length, 5000);
  state.v3EconomicEvents.push({ _id: "ORDER_RECEIVED:limit-05000", domain: "V3", receivedAt });
  assert.strictEqual(new Set((await scanEvents(db, period)).map(row => row._id)).size, 5001);
  console.log("Weekly scan includes all 5001 in-period receipts");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
