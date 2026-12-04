// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { monthStart } = require("./v3-manual-grant");

const COLLECTION = "v3ReceiptMonths";
const idFor = (month) => `V3_RECEIPT_MONTH:${month}`;
function fail(code) { throw Object.assign(new Error(code), { code }); }
function validDate(value) { return value instanceof Date && Number.isFinite(value.getTime()); }
function receiptMonth(now) {
  if (!validDate(now)) fail("V3_RECEIPT_MONTH_INVALID");
  const shifted = new Date(now.getTime() + 8 * 3600000);
  const month = `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
  monthStart(month);
  return month;
}
function followingMonth(month) {
  monthStart(month);
  const year = Number(month.slice(0, 4)); const m = Number(month.slice(5));
  return m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, "0")}`;
}
async function find(tx, month) {
  return (await tx.collection(COLLECTION).where({ _id: idFor(month) }).limit(1).get()).data[0] || null;
}
function validate(record, month) {
  if (!record || record._id !== idFor(month) || record.domain !== "V3" || record.month !== month
    || !["OPEN", "CLOSED"].includes(record.status) || !Number.isSafeInteger(record.revision) || record.revision < 0) fail("V3_RECEIPT_MONTH_INCONSISTENT");
}

// Called inside the same transaction that commits the receipt event. Both
// receipts and the month closer write this document, forcing a write conflict
// if a transaction straddles the closing boundary.
async function touchReceiptMonth({ transaction, db, now }) {
  const month = receiptMonth(now);
  const record = await find(transaction, month);
  if (!record) {
    await transaction.collection(COLLECTION).add({ data: { _id: idFor(month), domain: "V3", month,
      status: "OPEN", revision: 1, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
  } else {
    validate(record, month);
    if (record.status !== "OPEN") fail("V3_RECEIPT_MONTH_CLOSED");
    if (record.revision >= Number.MAX_SAFE_INTEGER) fail("V3_RECEIPT_MONTH_INCONSISTENT");
    await transaction.collection(COLLECTION).doc(record._id).update({ data: { revision: db.command.inc(1), updatedAt: db.serverDate(), lastReceiptAt: now } });
  }
  return month;
}

// Internal only. All receipt writers must use the fence before this can be
// used as a snapshot barrier, and old unfenced invocations must have drained.
async function closeReceiptMonth({ db, month, now = new Date(), runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (!validDate(now) || now < monthStart(followingMonth(month))) fail("V3_RECEIPT_MONTH_NOT_ENDED");
  const execute = async (tx) => {
    const record = await find(tx, month);
    if (!record) {
      await tx.collection(COLLECTION).add({ data: { _id: idFor(month), domain: "V3", month,
        status: "CLOSED", revision: 0, createdAt: db.serverDate(), updatedAt: db.serverDate(), closedAt: db.serverDate() } });
      return { closed: true, month };
    }
    validate(record, month);
    if (record.status === "CLOSED") return { closed: false, reason: "ALREADY_CLOSED", month };
    await tx.collection(COLLECTION).doc(record._id).update({ data: { status: "CLOSED", closedAt: db.serverDate(), updatedAt: db.serverDate() } });
    return { closed: true, month };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-close-receipt-month" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-close-receipt-month-recheck" });
  }
  return result.result || result;
}

module.exports = { COLLECTION, receiptMonth, followingMonth, touchReceiptMonth, closeReceiptMonth };
