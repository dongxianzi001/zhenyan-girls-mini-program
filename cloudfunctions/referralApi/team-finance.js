const { check, fen, index, byValues, read, monthOf, weeklySettlementDate } = require("./team-read");
const { deriveFormalDirectSource } = require("./_shared/v3-formal-direct-source");
const { calculateTeamRewardFen, calculatePeerRewardFen } = require("./_shared/v3-team-peer-reward");
const { V3_FINANCE_RULE_VERSION } = require("./_shared/v3-direct-reward");

const fund = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const types = ["DIRECT", "TEAM", "PEER", "NATIONAL"];
const ids = (db, table, keys) => byValues(db, table, "_id", keys, fund).then(index);
function sum(rows, value) {
  return rows.reduce((total, row) => fen(total + fen(value(row))), 0);
}
async function directEvidence(db, events) {
  const orders = index(await byValues(db, "orders", "_id", events.map(e => e.orderId),
    { economicDomain: "V3", fundDomain: "FORMAL", isTestData: false }));
  const [payments, members, relations] = await Promise.all([
    ids(db, "v3FormalPaymentEvidence", [...orders.values()].map(o => o.paymentReview?.evidenceId).filter(Boolean)),
    ids(db, "v3EconomicMembers", events.flatMap(e => [e.buyerMemberId, e.ancestorMemberIds[0]])),
    ids(db, "v3ReferralRelations", events.map(e => "V3_RELATION:" + e.buyerMemberId))
  ]);
  const identities = await ids(db, "v3InitialMemberIdentities", [...members.values()].map(m => "INITIAL_MEMBER:" + m.userId));
  const results = new Map();
  for (const event of events) {
    const order = orders.get(event.orderId), buyer = members.get(event.buyerMemberId);
    const beneficiary = members.get(event.ancestorMemberIds[0]);
    const source = deriveFormalDirectSource({ order, event, payment: payments.get(order?.paymentReview?.evidenceId),
      buyer, buyerIdentity: identities.get("INITIAL_MEMBER:" + buyer?.userId), beneficiary,
      beneficiaryIdentity: identities.get("INITIAL_MEMBER:" + beneficiary?.userId), relation: relations.get("V3_RELATION:" + buyer?._id) });
    check(source);
    results.set(event._id, { ...source, orderNo: typeof order.orderNo === "string" ? order.orderNo : "" });
  }
  return results;
}
function verifyEntry(credit, entry, memberId) {
  check(credit && entry && entry.memberId === memberId && credit.beneficiaryMemberId === memberId &&
    entry.walletId === "V3_FORMAL_WALLET:" + memberId && entry._id === "V3_FORMAL_WALLET_ENTRY:" + credit._id &&
    entry.type === "REWARD_CREDIT" && entry.creditId === credit._id && credit.status === "SETTLED" &&
    entry.rewardType === credit.type && credit.ruleVersion === V3_FINANCE_RULE_VERSION &&
    credit.itemHash && credit.itemHash === entry.itemHash && entry.amountFen === fen(credit.amountFen) &&
    fen(entry.afterAvailableFen) - fen(entry.beforeAvailableFen) === entry.amountFen && entry.createdAt instanceof Date);
}
async function finance(db, root, week, month) {
  const memberId = root._id, owner = { ...fund, memberId }, beneficiary = { ...fund, beneficiaryMemberId: memberId };
  const [events, peers, credits, entries, wallets, paid, nationalRun, contributions] = await Promise.all([
    read(db, "v3EconomicEvents", { ...fund, type: "ORDER_RECEIVED", ancestorMemberIds: memberId }),
    read(db, "v3FormalPeerAccruals", beneficiary), read(db, "v3FormalSettlementCredits", beneficiary),
    read(db, "v3FormalWalletEntries", owner), read(db, "v3FormalWallets", owner),
    read(db, "v3FormalWithdrawRequests", { ...owner, status: "PAID" }, { _id: true, finalEntryId: true, amountFen: true,
      externalPaidAmountFen: true, externalPaymentReference: true, externalPaidAt: true, evidenceRef: true }),
    ids(db, "v3FormalSettlementRuns", ["V3_FORMAL_MONTH:NATIONAL:" + month]),
    read(db, "v3LifetimeContributions", owner)
  ]);
  const [direct, teams, peerCredits, peerRelations] = await Promise.all([
    directEvidence(db, events), ids(db, "v3FormalTeamSources", events.map(e => "V3_FORMAL_TEAM_SOURCE:" + e._id)),
    ids(db, "v3FormalSettlementCredits", peers.map(p => p.sourceTeamId)),
    ids(db, "v3ReferralRelations", peers.map(p => "V3_RELATION:" + p.subordinateMemberId))
  ]);
  const peerEntries = await ids(db, "v3FormalWalletEntries", peers.map(p => "V3_FORMAL_WALLET_ENTRY:" + p.sourceTeamId));
  const received = index(events), lifetimeByBuyer = new Map();
  for (const row of contributions) {
    const event = received.get(row.eventId);
    check(event && row._id === "V3_L:" + event._id + ":" + memberId && row.amountFen === event.amountFen);
    lifetimeByBuyer.set(event.buyerMemberId, fen((lifetimeByBuyer.get(event.buyerMemberId) || 0) + fen(row.amountFen)));
  }
  const ledger = index(entries), facts = new Map(), markets = [], missing = [];
  const monthRuns = await ids(db, "v3FormalSettlementRuns", credits.filter(c => ["PEER", "NATIONAL"].includes(c.type)).map(c => c.runId));
  function add(type, sourceId, sourceMember, amountFen, at, fields = {}) {
    const key = type + "/" + sourceId;
    check(!facts.has(key));
    facts.set(key, { type, sourceId, sourceMember, accruedFen: fen(amountFen), postedFen: 0,
      at, week: weeklySettlementDate(at), month: monthOf(at), ...fields });
  }
  for (const event of events) {
    check(event._id === "ORDER_RECEIVED:" + event.orderId && event.buyerMemberId !== memberId &&
      Array.isArray(event.ancestorMemberIds) && event.ancestorMemberIds.includes(memberId) && !event.economicExclusion);
    const at = event.receivedAt, source = direct.get(event._id);
    const fields = { orderId: event.orderId, orderNo: source.orderNo };
    if (source?.beneficiaryMemberId === memberId) add("DIRECT", event._id, event.buyerMemberId, source.amountFen, at, fields);
    const team = teams.get("V3_FORMAL_TEAM_SOURCE:" + event._id);
    if (!team) { if (event.performanceConfigSnapshot?.teamPerformanceEligible !== false) missing.push(at); continue; }
    check(team.eventId === event._id && team.orderId === event.orderId && team.buyerMemberId === event.buyerMemberId &&
      +team.receivedAt === +at && team.amountFen === event.amountFen && team.week === weeklySettlementDate(at) &&
      team.month === monthOf(at) && team.sourceEvidenceHash && team.receiptsHash === source.evidenceHash && team.ruleVersion === V3_FINANCE_RULE_VERSION &&
      Array.isArray(team.recipients) && ["PENDING", "COMPLETE"].includes(team.walletPostingStatus));
    const eligible = team.recipients.filter(r => r.memberId === memberId);
    check(eligible.length <= 1);
    if (!eligible.length) continue;
    const r = eligible[0];
    check(team.eligible === true && ["DISTRICT", "CITY", "PROVINCE"].includes(r.level) &&
      r.amountFen === calculateTeamRewardFen(event.amountFen, r.level));
    markets.push({ week: team.week, month: team.month, amountFen: fen(team.amountFen), level: r.level, sourceMember: event.buyerMemberId });
    add("TEAM", event._id, event.buyerMemberId, r.amountFen, at, { ...fields, expectsCredit: team.walletPostingStatus === "COMPLETE" });
  }
  for (const p of peers) {
    const source = peerCredits.get(p.sourceTeamId), entry = peerEntries.get("V3_FORMAL_WALLET_ENTRY:" + p.sourceTeamId);
    verifyEntry(source, entry, p.subordinateMemberId);
    const relation = peerRelations.get("V3_RELATION:" + p.subordinateMemberId);
    check(relation && relation.memberId === p.subordinateMemberId && relation.referrerMemberId === memberId &&
      relation.boundAt instanceof Date && relation.boundAt <= source.settledAt &&
      source.runId === "V3_FORMAL_TEAM_SOURCE:" + source.sourceId && source.level === p.level &&
      ["DISTRICT", "CITY", "PROVINCE"].includes(p.level) && p.amountFen === calculatePeerRewardFen(source.amountFen, p.level));
    check(source.type === "TEAM" && p.type === "PEER" && p.eligible === true && p.status === "ACCRUED" &&
      p.postingEvidenceHash && source.peerAccrualId === p._id && source.peerAccrualStatus === "ACCRUED" &&
      p.ruleVersion === V3_FINANCE_RULE_VERSION && monthOf(source.settledAt) === p.month);
    add("PEER", p._id, p.subordinateMemberId, p.amountFen, source.settledAt, {
      sourceTeamId: source._id, sourceTeamRunId: source.runId, sourceBaseFen: source.amountFen, sourceAt: source.settledAt, expectsCredit: Boolean(p.monthlyRunId) });
  }
  for (const credit of credits) {
    const entry = ledger.get("V3_FORMAL_WALLET_ENTRY:" + credit._id);
    verifyEntry(credit, entry, memberId);
    if (["PEER", "NATIONAL"].includes(credit.type)) {
      const run = monthRuns.get(credit.runId);
      check(run && run._id === "V3_FORMAL_MONTH:" + credit.type + ":" + credit.month &&
        ["POSTING", "COMPLETE"].includes(run.status) && run.approvedBy && run.approvedAt instanceof Date);
    }
    if (credit.type === "NATIONAL") {
      check(credit.sourceId === "V3_NATIONAL:" + credit.month + ":" + memberId &&
        credit.runId === "V3_FORMAL_MONTH:NATIONAL:" + credit.month &&
        fen(credit.poolAFen) + fen(credit.poolBFen) === credit.amountFen);
      add("NATIONAL", credit.sourceId, null, credit.amountFen, entry.createdAt, {
        month: credit.month, poolAFen: credit.poolAFen, poolBFen: credit.poolBFen });
    }
    const row = facts.get(credit.type + "/" + credit.sourceId);
    check(row && !row.entryId && row.accruedFen === credit.amountFen && credit.runId);
    Object.assign(row, { postedFen: credit.amountFen, postedAt: entry.createdAt, runId: credit.runId, entryId: entry._id });
  }
  const rows = [...facts.values()];
  check(rows.every(r => r.expectsCredit === undefined || r.expectsCredit === Boolean(r.entryId)));
  check(entries.filter(e => e.type === "REWARD_CREDIT").length === credits.length);
  const wallet = wallets[0];
  check(wallets.length <= 1 && (wallet ? wallet._id === "V3_FORMAL_WALLET:" + memberId && wallet.userId === root.userId : !entries.length));
  const bankPaidFen = sum(paid, req => {
    const final = ledger.get(req.finalEntryId);
    check(final && req.finalEntryId === "V3_FORMAL_WITHDRAW_COMPLETE:" + req._id && final.requestId === req._id &&
      final.type === "WITHDRAW_COMPLETE" && final.amountFen === req.amountFen && final.amountFen === req.externalPaidAmountFen &&
      req.externalPaidAt instanceof Date && req.evidenceRef && req.externalPaymentReference);
    return final.amountFen;
  });
  check(entries.filter(e => e.type === "WITHDRAW_COMPLETE").length === paid.length);
  const currentWeek = r => r.week === week, currentMonth = r => r.month === month;
  const wApplicable = root.identityLevel !== "MEMBER", mApplicable = ["CITY", "PROVINCE"].includes(root.identityLevel);
  const w = wApplicable && !missing.some(at => weeklySettlementDate(at) === week) ? sum(markets.filter(currentWeek), r => r.amountFen) : null;
  const m = mApplicable && !missing.some(at => monthOf(at) === month) ? sum(markets.filter(r =>
    currentMonth(r) && ["CITY", "PROVINCE"].includes(r.level)), r => r.amountFen) : null;
  const postedTotal = sum(rows, r => r.postedFen);
  check(fen(wallet ? wallet.availableBalanceFen : 0) + fen(wallet ? wallet.frozenBalanceFen : 0) === postedTotal - bankPaidFen);
  const cards = types.map(type => {
    const mine = rows.filter(r => r.type === type), weekly = ["DIRECT", "TEAM"].includes(type);
    const period = mine.filter(weekly ? currentWeek : currentMonth);
    return { type, accruedFen: type === "TEAM" && missing.some(at => weeklySettlementDate(at) === week) ? null : sum(period, r => r.accruedFen),
      postedFen: sum(mine.filter(r => r.postedAt && (weekly ? weeklySettlementDate(r.postedAt) === week : monthOf(r.postedAt) === month)), r => r.postedFen),
      lifetimeFen: sum(mine, r => r.postedFen),
      ...(type === "NATIONAL" && { poolAFen: sum(period, r => r.poolAFen), poolBFen: sum(period, r => r.poolBFen),
        closed: nationalRun.get("V3_FORMAL_MONTH:NATIONAL:" + month)?.status === "COMPLETE", allocated: period.length > 0 }) };
  });
  const weeks = [...new Set(markets.map(r => r.week).filter(w => w < week))].sort().reverse();
  const fences = await ids(db, "v3ReceiptWeeks", weeks.map(w => "V3_RECEIPT_WEEK:" + w));
  const history = weeks.filter(w => fences.get("V3_RECEIPT_WEEK:" + w)?.status === "CLOSED").map(week => ({
    week, fen: missing.some(at => weeklySettlementDate(at) === week) ? null : sum(markets.filter(r => r.week === week), r => r.amountFen) }));
  return { rows, markets, missing, w, m, history, cards, lifetimeByBuyer,
    lifetimeComplete: sum(contributions, r => r.amountFen) === root.lifetimePerformanceFen, funds: {
    pendingFen: missing.length ? null : sum(rows.filter(r => !r.entryId), r => r.accruedFen),
    postedFen: postedTotal, availableFen: fen(wallet ? wallet.availableBalanceFen : 0),
    frozenFen: fen(wallet ? wallet.frozenBalanceFen : 0), bankPaidFen } };
}
module.exports = { finance, types, sum };
