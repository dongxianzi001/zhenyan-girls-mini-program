// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { prepareSourcePage, verifiedRows } = require("./v3-formal-source-pages");
const { createHash } = require("node:crypto");
const { isFormalOrderRuntime } = require("./v3-formal-order-runtime");
const { FORMAL_RECEIPT_SCOPE, isFormalReceipt } = require("./v3-formal-receipt-fence");
const { followingMonth } = require("./v3-receipt-month-fence");
const { monthStart } = require("./v3-manual-grant");
const { findFormalRow: find } = require("./v3-formal-direct-source");
const { scanEvents } = require("./v3-weekly-source-scan");
const { COLLECTION, matchesFormalTeamSource, previewFormalTeamSource } = require("./v3-formal-team-source");
const { allocateNationalDividend } = require("./v3-national-dividend");
const { V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");

const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }

function isFormalNationalPreviewRuntime(env, context) {
  return env?.V3_FORMAL_NATIONAL_PREVIEW === "enabled" && isFormalOrderRuntime(env, context);
}

async function readMonthFence(db, month, end, now) {
  const control = await find(db, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL");
  const fence = await find(db, "v3ReceiptMonths", `V3_RECEIPT_MONTH:${month}`);
  if (!isFormalReceipt(control) || !date(control.businessStartAt) || control.businessStartAt >= end
    || control.receiptWritersFenced !== true || control.approvalWritersFenced !== true || control.previousInstancesDrained !== true) {
    fail("V3_FORMAL_MONTH_CONTROL_NOT_READY");
  }
  if (!isFormalReceipt(fence) || fence.month !== month || fence.status !== "CLOSED"
    || !date(fence.closedAt) || fence.closedAt < end || fence.closedAt > now
    || !Number.isSafeInteger(fence.revision) || fence.revision < 0) fail("V3_FORMAL_N_MONTH_NOT_FENCED");
  return { businessStartAt: control.businessStartAt, receiptCount: fence.revision, closedAt: fence.closedAt };
}

// Monthly entitlement calculation only, over a complete formal receipt month.
async function previewFormalNationalMonth({ db, month, now = new Date(), runtimeContext, includeSources = false, collectIssues = false, prepare = false }) {
  if (!isFormalNationalPreviewRuntime(process.env, runtimeContext)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  const start = monthStart(month), end = monthStart(followingMonth(month));
  if (!date(now) || now < end) fail("V3_N_MONTH_NOT_ENDED");
  const seal = await readMonthFence(db, month, end, now);
  const window = { start, end, includeStart:true, includeEnd:false };
  const key = "NATIONAL:" + month;
  const issues = [];
  async function derive(event) {
      if (!isFormalReceipt(event) || event.receivedAt < seal.businessStartAt
        || event._id !== `ORDER_RECEIVED:${event.orderId}`) fail("V3_FORMAL_N_EVENT_INVALID");
      const task = await find(db, "v3EconomicTasks", `V3_TASK:MARKET_FORMAL:${event._id}`);
      if (!isFormalReceipt(task) || task.eventId !== event._id || task.kind !== "MARKET_FORMAL" || task.status !== "DONE") {
        fail("V3_FORMAL_N_MARKET_PENDING");
      }
      const actual = await previewFormalTeamSource({ db, eventId: event._id, runtimeContext });
      if (actual.month !== month || actual.amountFen !== event.amountFen
        || !matchesFormalTeamSource(await find(db, COLLECTION, actual._id), actual)) fail("V3_FORMAL_N_MARKET_INVALID");
      const evidence = [];
      evidence.push([event._id, actual.sourceEvidenceHash]);
      const order = await find(db, "orders", event.orderId);
      if (event.economicExclusion || order?.economicExclusion) {
        // A no-beneficiary acceptance receipt still counts towards the closed fence.
        // An order with any beneficiary requires a separately reconciled adjustment.
        const auditId = `V3_UNPAID_ACCEPTANCE:${event.orderId}`;
        const audit = await find(db, "adminAuditLogs", auditId);
        if (event.economicExclusion !== auditId || order?.economicExclusion !== auditId
          || !isFormalReceipt(audit) || audit.action !== "CONFIRM_UNPAID_ACCEPTANCE" || audit.orderId !== event.orderId
          || audit.amountFen !== event.amountFen || !audit.operator || !date(audit.createdAt)
          || event.ancestorMemberIds.length || actual.recipients.length) fail("V3_FORMAL_N_EXCLUSION_INVALID");
        evidence.push([auditId, audit.createdAt.toISOString()]);
        return { orderId:event.orderId, evidence, excluded:true };
      }
      return { orderId:event.orderId, receivedAt:event.receivedAt, amountFen:event.amountFen,
        markets:actual.recipients.filter(r=>r.level === "CITY" || r.level === "PROVINCE").map(({memberId,level})=>({memberId,level})), evidence };
  }
  let rows;
  if (seal.receiptCount > 100) {
    if (prepare) {
      const progress = await prepareSourcePage({ db, key, fence:seal, expected:seal.receiptCount, window,
        verifyFence: tx=>readMonthFence(tx,month,end,now), derive });
      return { complete:progress.complete, checked:progress.checked, expected:seal.receiptCount };
    }
    rows = await verifiedRows(db,key,seal,seal.receiptCount);
  } else {
    if (prepare) return { complete:true, checked:0, expected:seal.receiptCount };
    const events = await scanEvents(db,window);
    if (events.length !== seal.receiptCount) {
      if (!collectIssues) fail("V3_FORMAL_MONTH_COUNT_MISMATCH");
      issues.push({sourceId:"V3_RECEIPT_MONTH:"+month, code:"V3_FORMAL_MONTH_COUNT_MISMATCH"});
    }
    rows = [];
    for (const event of events) {
      try { rows.push(await derive(event)); }
      catch (error) {
        if (!collectIssues || !/^V3_[A-Z0-9_]+$/.test(error.code || "")) throw error;
        issues.push({sourceId:event._id, orderId:event.orderId, code:error.code});
      }
    }
  }
  let salesFen = 0, excludedCount = 0;
  const orders = new Set(), members = new Map(), evidence = [], sources = [];
  for (const row of rows) {
    if (orders.has(row.orderId)) fail("V3_FORMAL_N_EVENT_INVALID");
    orders.add(row.orderId);
    evidence.push(...row.evidence);
    if (row.excluded) { excludedCount++; continue; }
    if (includeSources) sources.push({ orderId:row.orderId, receivedAt:row.receivedAt, amountFen:row.amountFen, marketMemberIds:row.markets.map(r=>r.memberId) });
    salesFen += row.amountFen;
    if (!Number.isSafeInteger(salesFen)) fail("V3_N_AMOUNT_OVERFLOW");
    for (const {memberId,level} of row.markets) {
      const member = members.get(memberId) || {memberId,level,monthlyPerformanceFen:0};
      if (member.level !== level) fail("V3_N_LEVEL_INCONSISTENT");
      member.monthlyPerformanceFen += row.amountFen;
      if (!Number.isSafeInteger(member.monthlyPerformanceFen)) fail("V3_N_AMOUNT_OVERFLOW");
      members.set(memberId,member);
    }
  }
  const current = await readMonthFence(db, month, end, now);
  if (current.receiptCount !== seal.receiptCount || current.closedAt.getTime() !== seal.closedAt.getTime()
    || current.businessStartAt.getTime() !== seal.businessStartAt.getTime()) fail("V3_FORMAL_N_FENCE_CHANGED");
  if (issues.length) return { month, issues };
  const ordered = [...members.values()].sort((a, b) => a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0);
  const snapshotDigest = createHash("sha256").update(JSON.stringify([
    "V3_FORMAL_NATIONAL_MONTH_1", V3_FINANCE_RULE_VERSION, month, seal.businessStartAt.toISOString(), seal.closedAt.toISOString(), evidence
  ])).digest("hex");
  return { ...FORMAL_RECEIPT_SCOPE, status: "PREVIEW_ONLY", month, eventCount: rows.length - excludedCount, excludedCount, salesFen, members: ordered,
    ruleVersion: V3_FINANCE_RULE_VERSION, snapshotDigest, ...(includeSources ? { sources } : {}), ...allocateNationalDividend(salesFen, ordered) };
}

module.exports = { isFormalNationalPreviewRuntime, previewFormalNationalMonth };
