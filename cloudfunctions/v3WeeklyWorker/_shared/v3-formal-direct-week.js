// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { prepareSourcePage, verifiedRows } = require("./v3-formal-source-pages");
const { createHash } = require("node:crypto");
const { scanEvents } = require("./v3-weekly-source-scan");
const { cutoff } = require("./v3-receipt-week-fence");
const { hasFormalWeekCoverage } = require("./v3-formal-receipt-fence");
const { weeklySettlementDate } = require("./v3-weekly-period");
const { V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");
const { deriveFormalDirectSource, findFormalRow: find, readFormalDirectEvidence } = require("./v3-formal-direct-source");
const { formalItemHash } = require("./v3-formal-settlement-link");
const { runTransactionWithRetry } = require("./transaction-retry");

const FUND = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const RUNS = "v3FormalSettlementRuns";
const ITEMS = "v3FormalSettlementItems";
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
const formal = (value) => value && Object.entries(FUND).every(([key, expected]) => value[key] === expected);
function fail(code) { throw Object.assign(new Error(code), { code }); }

async function readFence(db, settlementDate, end, now) {
  const control = await find(db, "v3WeeklySettlementControl", "V3_WEEK_CONTROL");
  const fence = await find(db, "v3ReceiptWeeks", `V3_RECEIPT_WEEK:${settlementDate}`);
  if (!hasFormalWeekCoverage(control, settlementDate) || (control.firstFormalDirectWeek && settlementDate < control.firstFormalDirectWeek)
    || !formal(fence) || fence.week !== settlementDate || fence.status !== "CLOSED"
    || !Number.isSafeInteger(fence.revision) || fence.revision < 0 || fence.boundaryCount !== 0
    || !date(fence.closedAt) || fence.closedAt <= end || fence.closedAt > now) fail("V3_FORMAL_DIRECT_WEEK_NOT_FENCED");
  return [control.fenceStartedAt.toISOString(), fence.revision, fence.closedAt.toISOString()];
}

async function scanFormalDirectWeek({ db, settlementDate, now = new Date(), checkpoint = false }) {
  const end = cutoff(settlementDate);
  const start = new Date(end.getTime() - 7 * 86400000);
  if (!date(now) || now.getTime() < end.getTime() + 2 * 3600000) fail("V3_FORMAL_DIRECT_WEEK_NOT_DUE");
  const fence = await readFence(db, settlementDate, end, now);
  const fenceStartedAt = Date.parse(fence[0]);
  const key = "DIRECT:" + settlementDate;
  async function derive(event) {
    if (!formal(event) || +event.receivedAt < fenceStartedAt || weeklySettlementDate(event.receivedAt) !== settlementDate) fail("V3_FORMAL_DIRECT_WEEK_SOURCE_INVALID");
    const source = deriveFormalDirectSource(await readFormalDirectEvidence(db, event));
    if (!source || (source.boundAt && source.boundAt > now)) fail("V3_FORMAL_DIRECT_WEEK_SOURCE_INVALID");
    return [event._id, source.evidenceHash, source.beneficiaryMemberId, source.amountFen];
  }
  let evidence;
  if (fence[1] > 100 && checkpoint) {
    const step = await prepareSourcePage({ db, key, fence, expected:fence[1], window:{start,end},
      verifyFence:tx=>readFence(tx,settlementDate,end,now), derive });
    if (!step.complete) return { scanning:true, checked:step.checked };
    evidence = await verifiedRows(db,key,fence,fence[1]);
  } else {
    const events = await scanEvents(db,{start,end});
    if (events.length !== fence[1]) fail("V3_FORMAL_DIRECT_WEEK_COUNT_MISMATCH");
    evidence = [];
    for (const event of events) evidence.push(await derive(event));
  }
  const items = [];
  let totalFen = 0;
  for (const [sourceId, sourceEvidenceHash, beneficiaryMemberId, amountFen] of evidence) {
    if (!amountFen) continue;
    items.push({ rewardId:"V3_FORMAL_DIRECT:" + sourceId, type:"DIRECT", sourceId, beneficiaryMemberId, amountFen,
      sourceEvidenceHash, ruleVersion:V3_FINANCE_RULE_VERSION });
    totalFen += amountFen;
    if (!Number.isSafeInteger(totalFen)) fail("V3_FORMAL_DIRECT_WEEK_TOTAL_INVALID");
  }
  const fenceSignature = JSON.stringify(fence);
  if (JSON.stringify(await readFence(db, settlementDate, end, now)) !== fenceSignature) fail("V3_FORMAL_DIRECT_WEEK_FENCE_CHANGED");
  const snapshotDigest = createHash("sha256").update(JSON.stringify([
    "V3_FORMAL_DIRECT_WEEK_1", settlementDate, fence, evidence
  ])).digest("hex");
  return { items, totalFen, receiptCount: evidence.length, snapshotDigest, fenceSignature, start, end };
}

// The caller is a trusted formal worker. This persists a verified snapshot
// and its items only. Posting each item is a separate wallet transaction.
async function prepareFormalDirectWeek({ db, settlementDate, now = new Date(), maxItems = 20 }) {
  if (!Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 100) fail("V3_FORMAL_DIRECT_WEEK_LIMIT_INVALID");
  const snapshot = await scanFormalDirectWeek({ db, settlementDate, now, checkpoint:true });
  if (snapshot.scanning) return { complete:false, nextIndex:0, checked:snapshot.checked };
  const runId = `V3_FORMAL_DIRECT_WEEK:${settlementDate}`;
  const itemCount = snapshot.items.length;
  const itemHashes = snapshot.items.map((item) => formalItemHash(item, snapshot.snapshotDigest));
  const expected = { ...FUND, _id: runId, settlementDate, itemCount, receiptCount: snapshot.receiptCount,
    totalFen: snapshot.totalFen, snapshotDigest: snapshot.snapshotDigest };
  async function stageNext(finalize = false) {
    const transact = (step) => runTransactionWithRetry(db, async (tx) => {
      const { end, fenceSignature } = snapshot;
      if (JSON.stringify(await readFence(tx, settlementDate, end, now)) !== fenceSignature) fail("V3_FORMAL_DIRECT_WEEK_FENCE_CHANGED");
      let run = await find(tx, RUNS, runId);
      if (!run) {
        run = { ...expected, nextIndex: 0, snapshotVerified: false, status: "PREPARING", createdAt: db.serverDate() };
        await tx.collection(RUNS).add({ data: run });
      }
      if (!Object.entries(expected).every(([key, value]) => run[key] === value)
        || !Number.isSafeInteger(run.nextIndex) || run.nextIndex < 0 || run.nextIndex > itemCount) fail("V3_FORMAL_DIRECT_WEEK_CONFLICT");
      if (run.status === "SETTLEMENT_COMPLETE") {
        if (run.snapshotVerified !== true || run.nextIndex !== itemCount || !date(run.completedAt)
          || JSON.stringify(run.itemHashes) !== JSON.stringify(itemHashes)) fail("V3_FORMAL_DIRECT_WEEK_CONFLICT");
        return { complete: true, nextIndex: run.nextIndex };
      }
      if (run.status !== "PREPARING" || run.snapshotVerified !== false) fail("V3_FORMAL_DIRECT_WEEK_CONFLICT");
      let nextIndex = run.nextIndex;
      if (finalize && nextIndex !== itemCount) fail("V3_FORMAL_DIRECT_WEEK_CONFLICT");
      if (!finalize && nextIndex < itemCount) {
        const index = nextIndex;
        const item = { ...FUND, ...snapshot.items[index], _id: `${runId}:ITEM:${index}`, runId, index, itemHash: itemHashes[index] };
        await tx.collection(ITEMS).add({ data: item });
        nextIndex++;
      }
      const after = finalize ? { nextIndex, itemHashes, status: "SETTLEMENT_COMPLETE", snapshotVerified: true, completedAt: now,
        postedNextIndex: 0, postedTotalFen: 0, walletPostingStatus: itemCount ? "PENDING" : "COMPLETE",
        walletPostedAt: itemCount ? null : now }
        : { nextIndex };
      const updated = await tx.collection(RUNS).doc(runId).update({ data: { ...after, updatedAt: db.serverDate() } });
      if (updated?.stats && updated.stats.updated !== 1) fail("V3_FORMAL_DIRECT_WEEK_CONFLICT");
      return { complete: finalize, nextIndex };
    }, { step });
    let result;
    try { result = await transact("v3-formal-direct-week-prepare"); }
    catch (error) {
      if (!/duplicate|E11000/i.test(String(error?.message || error?.errMsg || ""))) throw error;
      result = await transact("v3-formal-direct-week-recheck");
    }
    return result?.result ?? result;
  }
  let progress;
  for (let i = 0; i < maxItems; i++) {
    progress = await stageNext();
    if (progress.nextIndex === itemCount) break;
  }
  if (!progress.complete && progress.nextIndex === itemCount) {
    let index = 0;
    while (index < itemCount) {
      const result = await db.collection(ITEMS).where({ runId, index: db.command.gt(index - 1) })
        .orderBy("index", "asc").limit(100).get();
      if (!result.data.length) fail("V3_FORMAL_DIRECT_WEEK_ITEM_MISSING");
      for (const item of result.data) {
        if (!formal(item) || item._id !== `${runId}:ITEM:${index}` || item.index !== index || index >= itemCount
          || item.itemHash !== itemHashes[index] || formalItemHash(item, snapshot.snapshotDigest) !== itemHashes[index]) {
          fail("V3_FORMAL_DIRECT_WEEK_ITEM_INVALID");
        }
        index++;
      }
    }
    progress = await stageNext(true);
  }
  return { runId, itemCount, ...progress };
}

module.exports = { scanFormalDirectWeek, prepareFormalDirectWeek };
