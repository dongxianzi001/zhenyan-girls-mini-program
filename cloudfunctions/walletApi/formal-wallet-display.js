const { findOne } = require("./_shared/wallet-service");
const { formalItemHash } = require("./_shared/v3-formal-settlement-link");

const SCOPE = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const scoped = (row) => row && Object.entries(SCOPE).every(([key, value]) => row[key] === value);
const amount = (value) => Number.isSafeInteger(value) && value >= 0;
const PENDING_LIMIT = 50;

function directEvidenceMatches(item, run) {
  const digest = formalItemHash(item, run.snapshotDigest);
  return item.itemHash === digest && run.itemHashes?.[item.index] === digest;
}

// Only read amounts already materialized by the formal settlement workers.
// A preview or an unverified settlement run is not a payable reward.
async function pendingRewardFen(db, memberId) {
  const direct = db.collection("v3FormalSettlementItems");
  const team = db.collection("v3FormalTeamSources").where({ ...SCOPE, "recipients.memberId": memberId, walletPostingStatus: "PENDING" });
  const openRuns = db.collection("v3FormalSettlementRuns").where({ ...SCOPE, status: "SETTLEMENT_COMPLETE", walletPostingStatus: "PENDING" });
  const peer = db.collection("v3FormalPeerAccruals").where({ ...SCOPE, beneficiaryMemberId: memberId, type: "PEER", status: "ACCRUED", monthlyRunId: db.command.exists(false) });
  const [runs, teamRows, peerRows] = await Promise.all([openRuns, team, peer].map((query) => query.limit(PENDING_LIMIT + 1).get()));
  if ([runs, teamRows, peerRows].some(({ data }) => data.length > PENDING_LIMIT)) return null;
  let total = 0;
  for (const run of runs.data) {
    if (!/^V3_FORMAL_DIRECT_WEEK:/.test(run._id)) continue;
    if (!scoped(run) || run.snapshotVerified !== true || !amount(run.postedNextIndex) || !amount(run.itemCount)
      || run.postedNextIndex >= run.itemCount || !/^[a-f0-9]{64}$/.test(run.snapshotDigest)
      || run.itemHashes?.length !== run.itemCount) return null;
    const { data: items } = await direct.where({ ...SCOPE, beneficiaryMemberId: memberId, type: "DIRECT",
      runId: run._id, index: db.command.gte(run.postedNextIndex) }).limit(PENDING_LIMIT + 1).get();
    if (items.length > PENDING_LIMIT) return null;
    for (const item of items) {
      if (!scoped(item) || item.beneficiaryMemberId !== memberId || item.runId !== run._id || item.type !== "DIRECT"
        || !amount(item.amountFen) || !amount(item.index) || item.index < run.postedNextIndex || !directEvidenceMatches(item, run)) return null;
      total += item.amountFen;
    }
  }
  for (const source of teamRows.data) {
    const recipients = source.recipients?.filter((row) => row.memberId === memberId);
    if (!scoped(source) || source.walletPostingStatus !== "PENDING" || !source.sourceEvidenceHash
      || recipients?.length !== 1 || !amount(recipients[0].amountFen)) return null;
    total += recipients[0].amountFen;
  }
  for (const source of peerRows.data) {
    if (source.monthlyRunId) continue;
    if (!scoped(source) || source.beneficiaryMemberId !== memberId || source.status !== "ACCRUED" || source.type !== "PEER"
      || source.eligible !== true || !source.postingEvidenceHash || !amount(source.amountFen)) return null;
    total += source.amountFen;
  }
  return amount(total) ? total : null;
}

async function rewardSource(db, entry) {
  if (!entry.creditId) return {};
  const credit = await findOne(db.collection("v3FormalSettlementCredits"), { ...SCOPE, _id: entry.creditId });
  if (!scoped(credit) || credit.status !== "SETTLED" || credit.beneficiaryMemberId !== entry.memberId
    || credit.itemHash !== entry.itemHash || credit.type !== entry.rewardType || credit.amountFen !== entry.amountFen) return {};
  const settlementDate = /^\d{4}-\d{2}-\d{2}$/.test(credit.settlementDate) ? credit.settlementDate : "";
  if (["NATIONAL", "PEER"].includes(credit.type)) return { settlementDate: credit.month };
  if (!["DIRECT", "TEAM"].includes(credit.type) || !/^ORDER_RECEIVED:[\w:-]+$/.test(credit.sourceId)) return { settlementDate };
  const event = await findOne(db.collection("v3EconomicEvents"), { ...SCOPE, _id: credit.sourceId, type: "ORDER_RECEIVED" });
  if (!event?.orderId) return { settlementDate };
  const order = await findOne(db.collection("orders"), { _id: event.orderId, economicDomain: "V3", fundDomain: "FORMAL", isTestData: false });
  const orderNo = typeof order?.orderNo === "string" && /^[\w-]+$/.test(order.orderNo) ? order.orderNo.slice(-8) : "";
  return { settlementDate, orderSuffix: orderNo };
}

module.exports = { pendingRewardFen, rewardSource };
