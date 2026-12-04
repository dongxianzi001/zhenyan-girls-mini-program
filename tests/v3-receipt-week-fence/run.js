const assert = require("assert");
const { cutoff, receiptWeeks, touchReceiptWeeks, closeReceiptWeek } = require("../../cloudfunctions/shared/v3-receipt-week-fence");
const { receiptMonth } = require("../../cloudfunctions/shared/v3-receipt-month-fence");
const { runTransactionWithRetry } = require("../../cloudfunctions/shared/transaction-retry");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const before = new Date("2026-10-27T13:59:59.999Z");
const boundary = new Date("2026-10-27T14:00:00.000Z");
const after = new Date("2026-10-27T14:00:00.001Z");
function database() {
  let rows = []; let version = 0; let gate = null;
  return { command: { inc: (value) => ({ op: "inc", value }) }, serverDate: () => after, data: () => structuredClone(rows),
    raceNextTwo() { let release; const wait = new Promise((resolve) => { release = resolve; }); gate = { remaining: 2, wait, release }; },
    async runTransaction(callback) {
      const snapshot = structuredClone(rows), observed = version;
      const tx = { collection() { return {
        where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: snapshot.filter((r) => r._id === _id) }) }) }),
        add: async ({ data }) => { if (snapshot.some((r) => r._id === data._id)) throw new Error("duplicate key"); snapshot.push(data); },
        doc: (_id) => ({ update: async ({ data }) => { const row = snapshot.find((r) => r._id === _id);
          for (const [key, value] of Object.entries(data)) row[key] = value && value.op === "inc" ? row[key] + value.value : value; } })
      }; } };
      const result = await callback(tx);
      if (gate && gate.remaining > 0) { const g = gate; g.remaining--; if (!g.remaining) g.release(); await g.wait; }
      if (observed !== version) throw Object.assign(new Error("TransactionConflict"), { code: "DATABASE_TRANSACTION_CONFLICT" });
      rows = snapshot; version++; return { result };
    } };
}
async function touch(db, now) { return runTransactionWithRetry(db, (tx) => touchReceiptWeeks({ transaction: tx, db, now }), { logger: null, sleep: async () => {} }); }
async function main() {
  const monthBefore = new Date("2026-10-31T15:59:59.999Z");
  const monthAfter = new Date("2026-10-31T16:00:00.001Z");
  assert.notStrictEqual(receiptMonth(monthBefore), receiptMonth(monthAfter));
  assert.deepStrictEqual(receiptWeeks(monthBefore).weeks, receiptWeeks(monthAfter).weeks);
  assert.strictEqual(receiptMonth(before), receiptMonth(after));
  assert.notDeepStrictEqual(receiptWeeks(before).weeks, receiptWeeks(after).weeks);
  assert.strictEqual(cutoff("2026-10-28").toISOString(), boundary.toISOString());
  assert.deepStrictEqual(receiptWeeks(boundary), { weeks: ["2026-10-28"], boundary: false });
  assert.deepStrictEqual(receiptWeeks(after), { weeks: ["2026-11-04"], boundary: false });
  assert.throws(() => cutoff("2026-10-29"), { code: "V3_RECEIPT_WEEK_INVALID" });
  const db = database();
  await assert.rejects(closeReceiptWeek({ db, week: "2026-10-28", now: after }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(closeReceiptWeek({ db, week: "2026-10-28", now: boundary, runtimeContext: context }), { code: "V3_RECEIPT_WEEK_NOT_ENDED" });
  await touch(db, before); await touch(db, before);
  assert.strictEqual(db.data()[0].revision, 2);
  assert.strictEqual((await closeReceiptWeek({ db, week: "2026-10-28", now: after, runtimeContext: context })).closed, true);
  assert.strictEqual((await closeReceiptWeek({ db, week: "2026-10-28", now: after, runtimeContext: context })).reason, "ALREADY_CLOSED");
  await assert.rejects(touch(db, before), { code: "V3_RECEIPT_WEEK_CLOSED" });
  const exact = database(); await touch(exact, boundary);
  assert.deepStrictEqual(exact.data().map((r) => [r.week, r.boundaryCount]), [["2026-10-28", 0]]);
  assert.strictEqual((await closeReceiptWeek({ db: exact, week: "2026-10-28", now: after, runtimeContext: context })).closed, true);
  const firstClose = database(); await touch(firstClose, before); firstClose.raceNextTwo();
  const race = await Promise.allSettled([closeReceiptWeek({ db: firstClose, week: "2026-10-28", now: after, runtimeContext: context }), touch(firstClose, before)]);
  assert.strictEqual(race[0].status, "fulfilled"); assert.strictEqual(race[1].reason.code, "V3_RECEIPT_WEEK_CLOSED");
  const firstReceipt = database(); await touch(firstReceipt, before); firstReceipt.raceNextTwo();
  await Promise.all([touch(firstReceipt, before), closeReceiptWeek({ db: firstReceipt, week: "2026-10-28", now: after, runtimeContext: context })]);
  assert.strictEqual(firstReceipt.data()[0].revision, 2);
  const empty = database(); empty.raceNextTwo();
  const emptyRace = await Promise.allSettled([closeReceiptWeek({ db: empty, week: "2026-10-28", now: after, runtimeContext: context }), touch(empty, before)]);
  assert.strictEqual(emptyRace[0].status, "fulfilled"); assert.strictEqual(emptyRace[1].reason.code, "V3_RECEIPT_WEEK_CLOSED");
  console.log("V3 receipt week fence tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
