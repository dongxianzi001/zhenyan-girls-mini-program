// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { receiptMonth, followingMonth } = require("./v3-receipt-month-fence");
const { monthStart } = require("./v3-manual-grant");
const { weeklySettlementDate } = require("./v3-weekly-period");
const { cutoff } = require("./v3-receipt-week-fence");
const { isFormalOrderRuntime } = require("./v3-formal-order-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");

const FORMAL_RECEIPT_SCOPE = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const isFormalReceipt = (row) => row?.domain === "V3" && row.fundDomain === "FORMAL" && row.isTestData === false;
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
const WEEK_MS = 7 * 86400000;
function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(tx, collection, id) {
  return (await tx.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null;
}

function hasFormalWeekCoverage(control, week) {
  if (!isFormalReceipt(control) || control.receiptWritersFenced !== true || control.previousInstancesDrained !== true
    || !date(control.fenceStartedAt)) return false;
  const end = cutoff(week);
  const start = end.getTime() - WEEK_MS;
  return control.fenceStartedAt.getTime() <= start
    || (control.firstFormalDirectWeek === week && control.fenceStartedAt <= end);
}

async function assertFormalReceiptWeek(source, now) {
  const week = weeklySettlementDate(now);
  const control = await find(source, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
  if (!hasFormalWeekCoverage(control, week) || typeof control.firstFormalDirectWeek !== "string"
    || !hasFormalWeekCoverage(control, control.firstFormalDirectWeek)
    || week < control.firstFormalDirectWeek || now < control.fenceStartedAt) {
    fail("V3_FORMAL_DIRECT_WEEK_NOT_FENCED");
  }
  if (control.lastFormalDirectWeek && week <= control.lastFormalDirectWeek) fail("V3_FORMAL_RECEIPT_FENCE_CLOSED");
  return week;
}

async function assertFormalReceiptReady(source, now) {
  const week = await assertFormalReceiptWeek(source, now);
  const control = await find(source, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
  if (!isFormalReceipt(control) || !date(control.businessStartAt) || now < control.businessStartAt
    || control.receiptWritersFenced !== true || control.approvalWritersFenced !== true || control.previousInstancesDrained !== true) {
    fail("V3_FORMAL_MONTH_CONTROL_NOT_READY");
  }
  const startMonth = receiptMonth(control.businessStartAt);
  if (control.firstMonth !== followingMonth(startMonth)
    && !(control.firstMonth === startMonth && monthStart(startMonth).getTime() === control.businessStartAt.getTime())) {
    fail("V3_FORMAL_MONTH_CONTROL_NOT_READY");
  }
  await Promise.all(formalReceiptPeriods(now, week).map(async (period) => {
    const row = await find(source, period.name, period.id);
    if (row) assertOpenFormalReceiptPeriod(row, period);
  }));
}

function formalReceiptPeriods(now, week) {
  const month = receiptMonth(now);
  return [
    { name: "v3ReceiptMonths", id: `V3_RECEIPT_MONTH:${month}`, key: "month", value: month },
    { name: "v3ReceiptWeeks", id: `V3_RECEIPT_WEEK:${week}`, key: "week", value: week }
  ];
}

function assertOpenFormalReceiptPeriod(row, period) {
  if (!isFormalReceipt(row) || row[period.key] !== period.value || !Number.isSafeInteger(row.revision) || row.revision < 0
    || row.revision >= Number.MAX_SAFE_INTEGER || (period.key === "week" && row.boundaryCount !== 0)) {
    fail("V3_FORMAL_RECEIPT_FENCE_INVALID");
  }
  if (row.status !== "OPEN") fail("V3_FORMAL_RECEIPT_FENCE_CLOSED");
}

async function touchFormalReceiptPeriods({ transaction, db, now }) {
  const week = await assertFormalReceiptWeek(transaction, now);
  for (const period of formalReceiptPeriods(now, week)) {
    const row = await find(transaction, period.name, period.id);
    if (!row) {
      await transaction.collection(period.name).add({ data: { ...FORMAL_RECEIPT_SCOPE, _id: period.id,
        [period.key]: period.value, status: "OPEN", revision: 1, ...(period.key === "week" ? { boundaryCount: 0 } : {}),
        lastReceiptAt: now, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
      continue;
    }
    assertOpenFormalReceiptPeriod(row, period);
    const updated = await transaction.collection(period.name).doc(period.id).update({ data: {
      revision: row.revision + 1, lastReceiptAt: now, updatedAt: db.serverDate()
    } });
    if (updated?.stats && updated.stats.updated !== 1) fail("V3_FORMAL_RECEIPT_FENCE_INVALID");
  }
}

// Internal settlement coordinator only, after all receipt writers use fences.
async function closeFormalReceiptWeek({ db, week, now = new Date(), runtimeContext, expectedRevision, expectedFenceStartedAt }) {
  if (!isFormalOrderRuntime(process.env, runtimeContext)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  const end = cutoff(week);
  if (!date(now) || now <= end) fail("V3_RECEIPT_WEEK_NOT_ENDED");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) fail("V3_FORMAL_DIRECT_WEEK_COUNT_MISMATCH");
  const execute = async (tx) => {
    const control = await find(tx, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
    if (!hasFormalWeekCoverage(control, week)) fail("V3_FORMAL_DIRECT_WEEK_NOT_FENCED");
    if (control.fenceStartedAt.getTime() !== expectedFenceStartedAt
      || week < control.firstFormalDirectWeek) fail("V3_FORMAL_DIRECT_WEEK_FENCE_CHANGED");
    const id = `V3_RECEIPT_WEEK:${week}`;
    const row = await find(tx, "v3ReceiptWeeks", id);
    if ((row ? row.revision : 0) !== expectedRevision) {
      fail("V3_FORMAL_DIRECT_WEEK_COUNT_MISMATCH");
    }
    if (!row) {
      await tx.collection("v3ReceiptWeeks").add({ data: { ...FORMAL_RECEIPT_SCOPE, _id: id, week, status: "CLOSED",
        revision: 0, boundaryCount: 0, createdAt: db.serverDate(), updatedAt: db.serverDate(), closedAt: now } });
      return { closed: true, week };
    }
    if (!isFormalReceipt(row) || row.week !== week || !["OPEN", "CLOSED"].includes(row.status)
      || !Number.isSafeInteger(row.revision) || row.revision < 0 || row.boundaryCount !== 0
      || (row.status === "CLOSED" && (!date(row.closedAt) || row.closedAt <= end || row.closedAt > now))) {
      fail("V3_FORMAL_RECEIPT_FENCE_INVALID");
    }
    if (row.status === "CLOSED") return { closed: false, reason: "ALREADY_CLOSED", week };
    const updated = await tx.collection("v3ReceiptWeeks").doc(id).update({ data: { status: "CLOSED", updatedAt: db.serverDate(), closedAt: now } });
    if (updated?.stats && updated.stats.updated !== 1) fail("V3_FORMAL_RECEIPT_FENCE_INVALID");
    return { closed: true, week };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-formal-close-receipt-week" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error?.message || error?.errMsg || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-formal-close-receipt-week-recheck" });
  }
  return result?.result ?? result;
}

async function closeFormalReceiptMonth({ db, month, now = new Date(), runtimeContext, expectedRevision }) {
  if (!isFormalOrderRuntime(process.env, runtimeContext)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  const nextMonth = followingMonth(month);
  const end = monthStart(nextMonth);
  if (!date(now) || now < end) fail("V3_RECEIPT_MONTH_NOT_ENDED");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) fail("V3_FORMAL_MONTH_COUNT_MISMATCH");
  const execute = async (tx) => {
    const control = await find(tx, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
    if (!isFormalReceipt(control) || control.receiptWritersFenced !== true || control.approvalWritersFenced !== true
      || control.previousInstancesDrained !== true || !date(control.businessStartAt) || control.businessStartAt > end) {
      fail("V3_FORMAL_MONTH_CONTROL_NOT_READY");
    }
    // A midnight launch may seal exactly one empty predecessor for its first run.
    if (control.businessStartAt.getTime() === end.getTime() && (control.firstMonth !== nextMonth || expectedRevision !== 0)) {
      fail("V3_FORMAL_MONTH_CONTROL_NOT_READY");
    }
    const id = `V3_RECEIPT_MONTH:${month}`;
    const row = await find(tx, "v3ReceiptMonths", id);
    if ((row ? row.revision : 0) !== expectedRevision) fail("V3_FORMAL_MONTH_COUNT_MISMATCH");
    if (!row) {
      await tx.collection("v3ReceiptMonths").add({ data: { ...FORMAL_RECEIPT_SCOPE, _id: id, month, status: "CLOSED",
        revision: 0, closedAt: now, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
      return { closed: true, month };
    }
    if (!isFormalReceipt(row) || row.month !== month || !["OPEN", "CLOSED"].includes(row.status)
      || (row.status === "CLOSED" && (!date(row.closedAt) || row.closedAt < end || row.closedAt > now))) {
      fail("V3_FORMAL_RECEIPT_FENCE_INVALID");
    }
    if (row.status === "CLOSED") return { closed: false, reason: "ALREADY_CLOSED", month };
    const update = await tx.collection("v3ReceiptMonths").doc(id).update({ data: { status: "CLOSED", closedAt: now, updatedAt: db.serverDate() } });
    if (update?.stats && update.stats.updated !== 1) fail("V3_FORMAL_RECEIPT_FENCE_INVALID");
    return { closed: true, month };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-formal-close-receipt-month" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error?.message || error?.errMsg || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-formal-close-receipt-month-recheck" });
  }
  return result?.result ?? result;
}

module.exports = { FORMAL_RECEIPT_SCOPE, isFormalReceipt, hasFormalWeekCoverage, assertFormalReceiptReady,
  touchFormalReceiptPeriods, closeFormalReceiptWeek, closeFormalReceiptMonth };
