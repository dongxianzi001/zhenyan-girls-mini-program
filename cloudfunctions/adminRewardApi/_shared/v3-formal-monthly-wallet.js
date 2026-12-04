// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("node:crypto");
const { monthStart } = require("./v3-manual-grant");
const { followingMonth } = require("./v3-receipt-month-fence");
const { isFormalOrderRuntime } = require("./v3-formal-order-runtime");
const { FORMAL_RECEIPT_SCOPE: fund, isFormalReceipt } = require("./v3-formal-receipt-fence");
const { findFormalRow: find } = require("./v3-formal-direct-source");
const { previewFormalNationalMonth } = require("./v3-formal-national-preview");
const { deriveFormalPeer } = require("./v3-formal-peer-accrual");
const { applyFormalWalletCredit } = require("./v3-formal-wallet-credit");
const { runTransactionWithRetry } = require("./transaction-retry");
const { V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");

const runs = "v3FormalSettlementRuns";
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function fail(code) { throw Object.assign(new Error(code), { code }); }

async function peerRows({ db, month, runtimeContext }) {
  const start = monthStart(month), end = monthStart(followingMonth(month));
  const where = { ...fund, type: "TEAM", status: "SETTLED", settledAt: db.command.gte(start).and(db.command.lt(end)) };
  const rows = [], evidence = [], issues = [];
  for (;;) {
    const { data } = await db.collection("v3FormalSettlementCredits").where(where).orderBy("_id", "asc").limit(100).get();
    for (const team of data) {
      try {
        const { decision, postingEvidenceHash, accrualId } = await deriveFormalPeer({ db, runtimeContext, teamId: team._id });
        evidence.push([team._id, postingEvidenceHash, decision]);
        if (!decision.eligible && team.peerAccrualStatus === "NOT_ELIGIBLE" && !team.peerAccrualId
          && team.peerAccrualReason === decision.reason) continue;
        const accrual = await find(db, "v3FormalPeerAccruals", accrualId);
        if (!decision.eligible || decision.month !== month || team.peerAccrualStatus !== "ACCRUED"
          || team.peerAccrualId !== accrualId || !isFormalReceipt(accrual) || accrual.type !== "PEER"
          || accrual.status !== "ACCRUED" || accrual.postingEvidenceHash !== postingEvidenceHash
          || Object.entries(decision).some(([key, value]) => accrual[key] !== value)) fail("V3_MONTH_PEER_NOT_RECONCILED");
        rows.push({ sourceId: accrualId, sourceTeamId: team._id, orderEventId: team.sourceId,
          memberId: decision.beneficiaryMemberId, subordinateMemberId: decision.subordinateMemberId,
          baseFen: team.amountFen, rateBps: decision.level === "PROVINCE" ? 2000 : 5000, amountFen: decision.amountFen });
      } catch (error) {
        if (!/^V3_[A-Z0-9_]+$/.test(error.code || "")) throw error;
        issues.push({ sourceId: team._id, orderId: team.sourceId?.replace(/^ORDER_RECEIVED:/, "") || "", code: error.code });
      }
    }
    if (data.length < 100) break;
    where._id = db.command.gt(data[data.length - 1]._id);
  }
  // Reconcile both directions. A surviving accrual with a missing TEAM credit
  // must remain visible in its own month even when the TEAM scan is empty.
  const matched = new Set(rows.map(row => row.sourceId));
  const accrualFilter = { ...fund, month };
  for (;;) {
    const { data } = await db.collection("v3FormalPeerAccruals").where(accrualFilter).orderBy("_id", "asc").limit(100).get();
    for (const accrual of data) {
      if (!matched.has(accrual._id) && !issues.some(issue => issue.sourceId === accrual.sourceTeamId))
        issues.push({ sourceId: accrual._id, code: "V3_MONTH_PEER_NOT_RECONCILED" });
    }
    if (data.length < 100) break;
    accrualFilter._id = db.command.gt(data[data.length - 1]._id);
  }
  return { rows, issues, sourceDigest: hash(evidence) };
}

async function monthlyWalletSettlement({ db, month, kind, runtimeContext, operator, expectedDigest, post = false, now = new Date() }) {
  if (!isFormalOrderRuntime(process.env, runtimeContext) || !["PEER", "NATIONAL"].includes(kind)) fail("FORMAL_ENVIRONMENT_REQUIRED");
  const end = monthStart(followingMonth(month));
  if (!(now instanceof Date) || !Number.isFinite(+now) || now < end) fail("V3_MONTH_NOT_ENDED");
  const fence = await find(db, "v3ReceiptMonths", "V3_RECEIPT_MONTH:" + month);
  if (!isFormalReceipt(fence) || fence.status !== "CLOSED" || fence.month !== month || !(fence.closedAt instanceof Date)
    || fence.closedAt < end || fence.closedAt > now) fail("V3_MONTH_NOT_CLOSED");
  const runId = "V3_FORMAL_MONTH:" + kind + ":" + month;
  const previous = await find(db, runs, runId);
  if (previous && (!isFormalReceipt(previous) || previous.kind !== kind || previous.month !== month)) fail("V3_MONTH_SNAPSHOT_CHANGED");
  function blocked(issues) {
    if (post) fail("V3_MONTH_SOURCES_BLOCKED");
    return { kind, month, status: "RECONCILIATION_REQUIRED", enabled: false, issues, rows: [],
      previousStatus: previous?.status, postedCount: previous?.nextIndex || 0, postedFen: previous?.postedFen || 0,
      approvedBy: previous?.approvedBy, approvedAt: previous?.approvedAt };
  }
  let rows, sourceDigest, pools, issues;
  if (kind === "PEER") {
    ({ rows, sourceDigest, issues } = await peerRows({ db, month, runtimeContext }));
    if (issues.length) return blocked(issues);
  } else {
    const preview = await previewFormalNationalMonth({ db, month, runtimeContext, now, collectIssues: true });
    if (preview.issues?.length) return blocked(preview.issues);
    rows = preview.allocations.map(({ memberId, poolAFen, poolBFen, totalFen }) => ({
      memberId, sourceId: "V3_NATIONAL:" + month + ":" + memberId, poolAFen, poolBFen, amountFen: totalFen }));
    sourceDigest = preview.snapshotDigest;
    pools = { salesFen: preview.salesFen, orderCount: preview.eventCount, participantCount: rows.length,
      poolAFen: preview.poolAFen, poolBFen: preview.poolBFen,
      unallocatedAFen: preview.unallocatedAFen, unallocatedBFen: preview.unallocatedBFen };
    for (const pool of ["A", "B"]) {
      if (rows.reduce((sum, row) => sum + row["pool" + pool + "Fen"], preview["unallocated" + pool + "Fen"]) !== preview["pool" + pool + "Fen"])
        fail("V3_MONTH_POOL_MISMATCH");
    }
  }
  const digest = hash([V3_FINANCE_RULE_VERSION, kind, month, sourceDigest, rows]);
  const totalFen = rows.reduce((sum, row) => sum + row.amountFen, 0);
  if (!Number.isSafeInteger(totalFen) || rows.some(row => !Number.isSafeInteger(row.amountFen) || row.amountFen < 0)) fail("V3_MONTH_TOTAL_INVALID");
  if (previous && previous.digest !== digest) {
    const late = [];
    for (const row of rows.filter(row => row.amountFen > 0)) {
      const id = "V3_FORMAL_CREDIT:" + kind + ":" + hash([month, row.sourceId, row.memberId]);
      const applied = await find(db, "v3FormalSettlementCredits", id);
      if (!applied || applied.amountFen !== row.amountFen || applied.runId !== runId)
        late.push({ sourceId: row.sourceId, orderId: row.orderEventId?.replace(/^ORDER_RECEIVED:/, "") || "", code: "V3_MONTH_SNAPSHOT_CHANGED" });
    }
    return blocked(late.length ? late : [{ sourceId: runId, code: "V3_MONTH_SNAPSHOT_CHANGED" }]);
  }
  const validate = run => {
    if (run && (!isFormalReceipt(run) || run.digest !== digest || run.totalFen !== totalFen
      || !Number.isSafeInteger(run.nextIndex) || run.nextIndex < 0 || run.nextIndex > rows.length
      || !Number.isSafeInteger(run.postedFen) || run.postedFen < 0 || run.postedFen !== rows.slice(0, run.nextIndex).reduce((sum, row) => sum + row.amountFen, 0) || run.kind !== kind || run.month !== month || run.itemCount !== rows.length
      || (run.pools !== undefined && (!pools || !run.pools || Object.entries(pools).some(([k, v]) => run.pools[k] !== v)))
      || run.status !== (run.nextIndex === rows.length ? "COMPLETE" : "POSTING")
      || (run.status === "COMPLETE" && run.postedFen !== totalFen))) fail("V3_MONTH_SNAPSHOT_CHANGED");
  };
  if (post) {
    if (process.env.V3_FORMAL_MONTHLY_WALLET_RELEASE !== "enabled" || !operator || expectedDigest !== digest) fail("V3_MONTH_APPROVAL_REQUIRED");
    for (let i = 0; i < 5; i++) {
      const step = await runTransactionWithRetry(db, async tx => {
        const run = await find(tx, runs, runId);
        validate(run);
        if (run?.status === "COMPLETE") return { complete: true };
        const index = run?.nextIndex || 0, row = rows[index];
        if (row && row.amountFen > 0) {
          const member = await find(tx, "v3EconomicMembers", row.memberId);
          if (!isFormalReceipt(member) || member._id !== "V3_MEMBER:" + member.userId) fail("V3_MONTH_MEMBER_INVALID");
          const creditId = "V3_FORMAL_CREDIT:" + kind + ":" + hash([month, row.sourceId, row.memberId]);
          if (await find(tx, "v3FormalSettlementCredits", creditId)) fail("V3_MONTH_CREDIT_CONFLICT");
          const credit = { ...fund, _id: creditId, type: kind, status: "SETTLED", runId, month,
            ...row, beneficiaryMemberId: row.memberId, itemHash: hash([digest, row]), ruleVersion: V3_FINANCE_RULE_VERSION, settledAt: db.serverDate() };
          await applyFormalWalletCredit({ tx, db, credit, beneficiary: member });
        }
        if (row && kind === "PEER") {
          const accrual = await find(tx, "v3FormalPeerAccruals", row.sourceId);
          if (!isFormalReceipt(accrual) || accrual.monthlyRunId || accrual.amountFen !== row.amountFen
            || accrual.beneficiaryMemberId !== row.memberId || accrual.sourceTeamId !== row.sourceTeamId) fail("V3_MONTH_CREDIT_CONFLICT");
          await tx.collection("v3FormalPeerAccruals").doc(row.sourceId).update({ data: { monthlyRunId: runId, walletPostedAt: db.serverDate() } });
        }
        const nextIndex = index + (row ? 1 : 0), postedFen = (run?.postedFen || 0) + (row?.amountFen || 0);
        const complete = nextIndex === rows.length;
        if (complete && postedFen !== totalFen) fail("V3_MONTH_TOTAL_INVALID");
        const state = { nextIndex, postedFen, status: complete ? "COMPLETE" : "POSTING", updatedAt: db.serverDate() };
        const audit = async action => tx.collection("adminAuditLogs").add({ data: {
          ...fund, _id: action + ":" + runId, action, targetType: "V3_FORMAL_MONTH", targetId: runId,
          operatorIdMasked: operator.slice(0, 12), operator, kind, month, digest, itemCount: rows.length,
          totalFen, postedFen, createdAt: db.serverDate()
        } });
        if (!run) await audit("APPROVE_FORMAL_MONTH");
        if (complete) await audit("COMPLETE_FORMAL_MONTH");
        if (run) await tx.collection(runs).doc(runId).update({ data: state });
        else await tx.collection(runs).add({ data: { ...fund, _id: runId, digest, sourceDigest, totalFen, kind, month,
          itemCount: rows.length, ...(pools ? { pools } : {}), approvedBy: operator, approvedAt: db.serverDate(), ...state } });
        return { complete };
      }, { step: "post-formal-month" });
      if ((step.result ?? step).complete) break;
    }
  }
  const run = await find(db, runs, runId);
  validate(run);
  return { kind, month, digest, totalFen, ...(pools ? { pools } : {}), postedFen: run?.postedFen || 0, postedCount: run?.nextIndex || 0,
    approvedBy: run?.approvedBy, approvedAt: run?.approvedAt, completedAt: run?.status === "COMPLETE" ? run.updatedAt : null,
    enabled: process.env.V3_FORMAL_MONTHLY_WALLET_RELEASE === "enabled", status: run?.status || "PREVIEW_ONLY", rows };
}
module.exports = { monthlyWalletSettlement };
