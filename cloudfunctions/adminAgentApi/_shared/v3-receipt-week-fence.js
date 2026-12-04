// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { weeklySettlementDate } = require("./v3-weekly-period");

const COLLECTION = "v3ReceiptWeeks";
const idFor = (week) => `V3_RECEIPT_WEEK:${week}`;
function fail(code) { throw Object.assign(new Error(code), { code }); }
function cutoff(week) {
  if (typeof week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(week)) fail("V3_RECEIPT_WEEK_INVALID");
  const day = new Date(`${week}T00:00:00.000Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== week || day.getUTCDay() !== 3) fail("V3_RECEIPT_WEEK_INVALID");
  return new Date(day.getTime() - 10 * 3600000);
}
function receiptWeeks(now) {
  return { weeks: [weeklySettlementDate(now)], boundary: false };
}
async function find(tx, week) { return (await tx.collection(COLLECTION).where({ _id: idFor(week) }).limit(1).get()).data[0] || null; }
function validate(record, week) {
  if (!record || record._id !== idFor(week) || record.domain !== "V3" || record.week !== week
    || !["OPEN", "CLOSED"].includes(record.status) || !Number.isSafeInteger(record.revision) || record.revision < 0
    || !Number.isSafeInteger(record.boundaryCount) || record.boundaryCount < 0 || record.boundaryCount > record.revision) fail("V3_RECEIPT_WEEK_INCONSISTENT");
}

// Called in the receipt transaction. Exact cutoff belongs to the ending week.
async function touchReceiptWeeks({ transaction, db, now }) {
  const { weeks, boundary } = receiptWeeks(now);
  for (const week of weeks) {
    const record = await find(transaction, week);
    if (!record) {
      await transaction.collection(COLLECTION).add({ data: { _id: idFor(week), domain: "V3", week, status: "OPEN",
        revision: 1, boundaryCount: boundary ? 1 : 0, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
    } else {
      validate(record, week);
      if (record.status !== "OPEN") fail("V3_RECEIPT_WEEK_CLOSED");
      if (record.revision >= Number.MAX_SAFE_INTEGER) fail("V3_RECEIPT_WEEK_INCONSISTENT");
      const update = { revision: db.command.inc(1), updatedAt: db.serverDate() };
      if (boundary) update.boundaryCount = db.command.inc(1);
      await transaction.collection(COLLECTION).doc(record._id).update({ data: update });
    }
  }
  return { weeks, boundary };
}

// Internal coordinator only, after all receipt writers have the fence and old
// instances have drained. A pending boundary cannot be silently assigned.
async function closeReceiptWeek({ db, week, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now <= cutoff(week)) fail("V3_RECEIPT_WEEK_NOT_ENDED");
  const execute = async (tx) => {
    const record = await find(tx, week);
    if (!record) {
      await tx.collection(COLLECTION).add({ data: { _id: idFor(week), domain: "V3", week, status: "CLOSED", revision: 0,
        boundaryCount: 0, createdAt: db.serverDate(), updatedAt: db.serverDate(), closedAt: db.serverDate() } });
      return { closed: true, week };
    }
    validate(record, week);
    if (record.boundaryCount) fail("WEEKLY_CUTOFF_BOUNDARY_UNDECIDED");
    if (record.status === "CLOSED") return { closed: false, reason: "ALREADY_CLOSED", week };
    await tx.collection(COLLECTION).doc(record._id).update({ data: { status: "CLOSED", closedAt: db.serverDate(), updatedAt: db.serverDate() } });
    return { closed: true, week };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-close-receipt-week" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-close-receipt-week-recheck" });
  }
  return result.result || result;
}
module.exports = { COLLECTION, cutoff, receiptWeeks, touchReceiptWeeks, closeReceiptWeek };
