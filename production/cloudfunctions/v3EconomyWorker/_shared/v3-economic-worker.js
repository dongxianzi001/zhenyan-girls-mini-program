// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { AUTO_RECEIPT_DELAY_MS } = require("./v3-receipt-due");
const { autoReceiveV3Order } = require("./v3-auto-receipt");
const { recordV3LifetimePerformance } = require("./v3-lifetime-performance");
const { createSimulatedDirectReward } = require("./v3-simulated-direct");
const { recordV3SimulatedNationalSale } = require("./v3-simulated-national-sales");
const { recordV3DirectRecruit } = require("./v3-direct-recruit");
const { recordSimulatedMarkets } = require("./v3-simulated-markets");
const { isFormalOrderRuntime, matchesFundDomain } = require("./v3-formal-order-runtime");
const { recordFormalTeamSource } = require("./v3-formal-team-source");

const GROWTH_HANDLERS = Object.freeze({ LIFETIME: recordV3LifetimePerformance, DIRECT_RECRUIT: recordV3DirectRecruit });
const FORMAL_HANDLERS = Object.freeze({ ...GROWTH_HANDLERS, MARKET_FORMAL: recordFormalTeamSource });
const HANDLERS = Object.freeze({ ...GROWTH_HANDLERS,
  DIRECT_SIMULATION: createSimulatedDirectReward, NATIONAL_SIMULATION: recordV3SimulatedNationalSale, MARKET_SIMULATION: recordSimulatedMarkets });
const PAGE_SIZE = 20;
const MAX_PAGES = 5;
function errorCode(error) {
  const code = String(error && error.code || "PROCESSING_FAILED");
  return /^[A-Z0-9_]{1,80}$/.test(code) ? code : "PROCESSING_FAILED";
}

// This function is internal. The event function must independently authenticate
// the platform timer and must not pass timestamps or task IDs from event data.
async function runV3EconomicWorker({ db, runtimeContext, now: fixedNow, clock = Date.now, formal = false }) {
  const now = fixedNow === undefined ? new Date() : fixedNow;
  if (formal ? !isFormalOrderRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) {
    throw Object.assign(new Error("TEST_ENVIRONMENT_REQUIRED"), { code: "TEST_ENVIRONMENT_REQUIRED" });
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new RangeError("INVALID_WORKER_TIME");
  const summary = { receipts: { processed: 0, failed: 0 }, tasks: { processed: 0, failed: 0 }, errorCodes: {} };
  const recordError = (error) => { const code = errorCode(error); summary.errorCodes[code] = (summary.errorCodes[code] || 0) + 1; return code; };
  const receiptDeadline = clock() + 10000;
  const receiptScope = { economicDomain: "V3", status: "SHIPPED", ...(formal ? { fundDomain: "FORMAL", isTestData: false } : {}) };
  const latestShipment = new Date(now.getTime() - AUTO_RECEIPT_DELAY_MS);
  const { command } = db;
  let lastOrder;
  for (let page = 0; page < MAX_PAGES && clock() < receiptDeadline; page += 1) {
    // Earlier rows can leave SHIPPED between queries. Seek by the last
    // shipment time and ID so those changes cannot shift the next page.
    const query = lastOrder ? command.or(
      { ...receiptScope, shippedAt: command.gt(lastOrder.shippedAt).and(command.lte(latestShipment)) },
      { ...receiptScope, shippedAt: lastOrder.shippedAt, _id: command.gt(lastOrder._id) }
    ) : { ...receiptScope, shippedAt: command.lte(latestShipment) };
    const result = await db.collection("orders").where(query)
      .orderBy("shippedAt", "asc").orderBy("_id", "asc").limit(PAGE_SIZE).get();
    if (!result.data.length) break;
    for (const order of result.data) {
      if (clock() >= receiptDeadline) break;
      try {
        const receipt = await autoReceiveV3Order(Object.assign({ db, orderId: order._id, runtimeContext, formal }, fixedNow === undefined ? {} : { now }));
        if (receipt.received) summary.receipts.processed += 1;
      } catch (error) { summary.receipts.failed += 1; recordError(error); }
    }
    if (result.data.length < PAGE_SIZE) break;
    lastOrder = result.data[result.data.length - 1];
  }
  const handlers = formal ? FORMAL_HANDLERS : HANDLERS;
  const taskScope = { domain: "V3", status: "PENDING", ...(formal ? { fundDomain: "FORMAL", isTestData: false } : {}) };
  const taskDeadline = clock() + 20000;
  let skip = 0;
  const attemptedTasks = new Set();
  for (let page = 0; page < MAX_PAGES && clock() < taskDeadline; page += 1) {
    const result = await db.collection("v3EconomicTasks").where(taskScope)
      .orderBy("attempts", "asc").orderBy("createdAt", "asc").orderBy("_id", "asc").skip(skip).limit(PAGE_SIZE).get();
    if (!result.data.length) break;
    let failed = 0;
    for (const task of result.data) {
      if (clock() >= taskDeadline) break;
      if (!matchesFundDomain(task, formal)) { failed += 1; continue; }
      if (attemptedTasks.has(task._id)) { failed += 1; continue; }
      attemptedTasks.add(task._id);
      const filter = { ...taskScope, _id: task._id, kind: task.kind, eventId: task.eventId };
      try {
        if (!Object.hasOwn(handlers, task.kind) || task._id !== `V3_TASK:${task.kind}:${task.eventId}`) {
          throw Object.assign(new Error("V3_TASK_INVALID"), { code: "V3_TASK_INVALID" });
        }
        await handlers[task.kind]({ db, eventId: task.eventId, runtimeContext, formal });
        const update = await db.collection("v3EconomicTasks").where(filter).update({ data: { status: "DONE", completedAt: db.serverDate(), updatedAt: db.serverDate() } });
        if (!update.stats || update.stats.updated < 1) throw Object.assign(new Error("V3_TASK_UPDATE_FAILED"), { code: "V3_TASK_UPDATE_FAILED" });
        summary.tasks.processed += 1;
      } catch (error) {
        summary.tasks.failed += 1;
        const code = recordError(error);
        try {
          const update = await db.collection("v3EconomicTasks").where(filter).update({ data: { attempts: db.command.inc(1), lastErrorCode: code, lastAttemptAt: db.serverDate(), updatedAt: db.serverDate() } });
          if (!update.stats || update.stats.updated < 1) failed += 1;
        } catch (auditError) {
          // The task stays pending for retry even if recording its failure fails.
          failed += 1;
          recordError(auditError);
        }
      }
    }
    skip += failed;
    if (result.data.length < PAGE_SIZE) break;
  }
  return summary;
}
module.exports = { runV3EconomicWorker, PAGE_SIZE, MAX_PAGES };
