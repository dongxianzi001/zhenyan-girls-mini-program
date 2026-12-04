const assert = require("assert");
const { receiptMonth, followingMonth, touchReceiptMonth, closeReceiptMonth } = require("../../cloudfunctions/shared/v3-receipt-month-fence");
const { runTransactionWithRetry } = require("../../cloudfunctions/shared/transaction-retry");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const before = new Date("2026-10-31T15:59:59.999Z");
const after = new Date("2026-10-31T16:00:00.000Z");
function database() {
  let rows = []; let version = 0; let gate = null;
  const db = { command: { inc: (value) => ({ op: "inc", value }) }, serverDate: () => after,
    data: () => structuredClone(rows),
    raceNextTwo() { let release; const wait = new Promise((resolve) => { release = resolve; }); gate = { remaining: 2, wait, release }; },
    async runTransaction(callback) {
      const snapshot = structuredClone(rows); const observed = version;
      const tx = { collection() { return {
        where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: snapshot.filter((r) => r._id === _id) }) }) }),
        add: async ({ data }) => { if (snapshot.some((r) => r._id === data._id)) throw new Error("duplicate key"); snapshot.push(data); },
        doc: (_id) => ({ update: async ({ data }) => { const record = snapshot.find((r) => r._id === _id);
          for (const [key, value] of Object.entries(data)) record[key] = value && value.op === "inc" ? record[key] + value.value : value; } })
      }; } };
      const result = await callback(tx);
      if (gate && gate.remaining > 0) { const g = gate; g.remaining -= 1; if (!g.remaining) g.release(); await g.wait; }
      if (observed !== version) throw Object.assign(new Error("TransactionConflict"), { code: "DATABASE_TRANSACTION_CONFLICT" });
      rows = snapshot; version += 1; return { result };
    } };
  return db;
}
async function touch(db, now) { return runTransactionWithRetry(db, (tx) => touchReceiptMonth({ transaction: tx, db, now }), { logger: null, sleep: async () => {} }); }
async function main() {
  assert.strictEqual(receiptMonth(before), "2026-10");
  assert.strictEqual(receiptMonth(after), "2026-11");
  assert.strictEqual(followingMonth("2026-12"), "2027-01");
  const db = database();
  await assert.rejects(closeReceiptMonth({ db, month: "2026-10", now: after }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(closeReceiptMonth({ db, month: "2026-10", now: before, runtimeContext: context }), { code: "V3_RECEIPT_MONTH_NOT_ENDED" });
  await touch(db, before); await touch(db, before);
  assert.strictEqual(db.data()[0].revision, 2);
  assert.strictEqual((await closeReceiptMonth({ db, month: "2026-10", now: after, runtimeContext: context })).closed, true);
  assert.strictEqual((await closeReceiptMonth({ db, month: "2026-10", now: after, runtimeContext: context })).reason, "ALREADY_CLOSED");
  await assert.rejects(touch(db, before), { code: "V3_RECEIPT_MONTH_CLOSED" });
  await touch(db, after);
  assert.strictEqual(db.data().length, 2);
  const closingFirst = database(); await touch(closingFirst, before); closingFirst.raceNextTwo();
  const results = await Promise.allSettled([
    closeReceiptMonth({ db: closingFirst, month: "2026-10", now: after, runtimeContext: context }), touch(closingFirst, before)
  ]);
  assert.strictEqual(results[0].status, "fulfilled");
  assert.strictEqual(results[1].status, "rejected");
  assert.strictEqual(results[1].reason.code, "V3_RECEIPT_MONTH_CLOSED");
  assert.strictEqual(closingFirst.data()[0].revision, 1);
  const receiptFirst = database(); await touch(receiptFirst, before); receiptFirst.raceNextTwo();
  const done = await Promise.all([
    touch(receiptFirst, before), closeReceiptMonth({ db: receiptFirst, month: "2026-10", now: after, runtimeContext: context })
  ]);
  assert.strictEqual(done[1].closed, true);
  assert.strictEqual(receiptFirst.data()[0].revision, 2);
  assert.strictEqual(receiptFirst.data()[0].status, "CLOSED");
  const emptyMonth = database(); emptyMonth.raceNextTwo();
  const emptyResults = await Promise.allSettled([
    closeReceiptMonth({ db: emptyMonth, month: "2026-10", now: after, runtimeContext: context }), touch(emptyMonth, before)
  ]);
  assert.strictEqual(emptyResults[0].status, "fulfilled");
  assert.strictEqual(emptyResults[1].status, "rejected");
  assert.strictEqual(emptyResults[1].reason.code, "V3_RECEIPT_MONTH_CLOSED");
  assert.strictEqual(emptyMonth.data()[0].status, "CLOSED");
  console.log("V3 receipt month fence tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
