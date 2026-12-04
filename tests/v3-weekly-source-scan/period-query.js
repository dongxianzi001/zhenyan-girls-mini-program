const assert = require("assert");
const { database } = require("./run");
const { scanEvents } = require("../../cloudfunctions/shared/v3-weekly-source-scan");

(async () => {
  const start = new Date("2026-10-01T00:00:00Z"), end = new Date("2026-11-01T00:00:00Z");
  const rows = [
    { _id: "a-start", domain: "V3", receivedAt: start },
    { _id: "z-end", domain: "V3", receivedAt: end }
  ];
  for (let i = 0; i < 105; i++) rows.push({ _id: `m-${String(i).padStart(3, "0")}`, domain: "V3", receivedAt: new Date("2026-10-15T00:00:00Z") });
  for (let i = 0; i < 5100; i++) rows.push({ _id: `old-${String(i).padStart(4, "0")}`, domain: "V3", receivedAt: new Date("2026-09-01T00:00:00Z") });
  const db = database({ v3EconomicEvents: rows });
  const week = await scanEvents(db, { start, end });
  assert.strictEqual(week.length, 106);
  assert.strictEqual(week.some((row) => row._id === "a-start"), false);
  assert.strictEqual(week.some((row) => row._id === "z-end"), true);
  const month = await scanEvents(db, { start, end, includeStart: true, includeEnd: false });
  assert.strictEqual(month.length, 106);
  assert.strictEqual(month.some((row) => row._id === "a-start"), true);
  assert.strictEqual(month.some((row) => row._id === "z-end"), false);
  console.log("Period scans retain boundary and pagination semantics with over 5000 historical events");
})().catch((error) => { console.error(error); process.exitCode = 1; });
