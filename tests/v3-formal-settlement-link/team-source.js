const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { database } = require("../v3-weekly-source-scan/run");
const { gradeFixture } = require("../v3-weekly-real-grade-flow/run");
const { grantHash } = require("../../cloudfunctions/shared/v3-monthly-promotion-activate");
const { previewFormalTeamSource, recordFormalTeamSource } = require("../../cloudfunctions/shared/v3-formal-team-source");
const { runFormalDirectWeek } = require("../../cloudfunctions/shared/v3-formal-direct-coordinator");
const { postFormalTeamSource, runFormalTeamBatch } = require("../../cloudfunctions/shared/v3-formal-team-post");
const { accrueFormalPeer, runFormalPeerBatch } = require("../../cloudfunctions/shared/v3-formal-peer-accrual");

const FORMAL = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const runtimeContext = { namespace: "cloud1-d0gg4j781065160fc" };
const eventId = "ORDER_RECEIVED:o";
function fixture() {
  const state = gradeFixture();
  for (const name of ["v3MonthlyPromotionControl", "v3MonthlyPromotionRuns", "v3GradeEvents", "v3ManualGradeGrants", "v3EconomicEvents",
    "v3EconomicMembers", "v3InitialMemberIdentities"]) {
    state[name].forEach((row) => Object.assign(row, FORMAL));
  }
  const [order] = state.orders;
  const [event] = state.v3EconomicEvents;
  const reference = "FORMAL-FIXTURE-TEAM";
  const transactionHash = createHash("sha256").update(reference).digest("hex");
  const proof = { ...FORMAL, _id: "V3_FORMAL_PAYMENT:o", orderId: "o", status: "CONFIRMED", amountFen: order.payAmountFen,
    transactionHash, claimId: `PAYMENT_TX:${transactionHash}`, reviewVersion: "a".repeat(64),
    confirmedBy: "finance-fixture", confirmedAt: order.paidAt };
  Object.assign(order, { ...FORMAL, thirdPartyTransactionNoNormalized: reference, paymentReview: { status: "CONFIRMED",
    evidenceId: proof._id, reviewVersion: proof.reviewVersion, confirmedBy: proof.confirmedBy, confirmedAt: proof.confirmedAt } });
  state.v3FormalPaymentEvidence = [proof];
  state.v3ReferralRelations = [{ ...FORMAL, _id: "V3_RELATION:V3_MEMBER:b", memberId: "V3_MEMBER:b",
    referrerMemberId: "V3_MEMBER:p", sourceOrderId: "o", boundAt: event.receivedAt }];
  state.v3EconomicMembers[0].referrerMemberId = "V3_MEMBER:p";
  state.v3EconomicMembers[1].identityLevel = "PROVINCE";
  state.adminAuditLogs = [];
  state.v3FormalTeamSources = [];
  state.v3FormalWallets = [];
  state.v3FormalWalletEntries = [];
  state.v3FormalSettlementRuns = [];
  state.v3FormalSettlementItems = [];
  state.v3FormalSettlementCredits = [];
  Object.assign(state.v3WeeklySettlementControl[0], FORMAL, { firstFormalDirectWeek: "2026-10-28" });
  Object.assign(state.v3ReceiptWeeks[0], FORMAL);
  return state;
}

function addManualGrade(state, userId, level, month = "2026-10") {
  const [template] = state.v3ManualGradeGrants;
  const memberId = `V3_MEMBER:${userId}`;
  if (!state.v3EconomicMembers.some((row) => row._id === memberId)) {
    state.v3EconomicMembers.push({ ...FORMAL, _id: memberId, userId });
    state.v3InitialMemberIdentities.push({ ...state.v3InitialMemberIdentities[0], _id: `INITIAL_MEMBER:${userId}`, memberId, userId });
  }
  const effectiveAt = new Date(`${month}-01T00:00:00+08:00`);
  const grant = { ...template, _id: `V3_MANUAL_GRANT:${memberId}:${month}`, userId, memberId, targetLevel: level,
    effectiveAt, effectiveMonth: month };
  state.v3ManualGradeGrants.push(grant);
  const run = state.v3MonthlyPromotionRuns.find((row) => row.effectiveMonth === month);
  run.manualGrantIds.push(grant._id);
  run.manualGrantHashes.push(grantHash(grant));
  run.manualNextIndex++;
  state.v3GradeEvents.push({ ...state.v3GradeEvents[0], _id: `V3_GRADE_EVENT:${grant._id}`, grantId: grant._id,
    memberId, toLevel: level, effectiveAt });
}

async function testPeerAccrual(grantMonth) {
  const state = fixture();
  const november = { ...state.v3MonthlyPromotionRuns[0], _id: "V3_PROMOTION_RUN:2026-11", effectiveMonth: "2026-11",
    effectiveAt: new Date("2026-10-31T16:00:00Z"), manualGrantIds: [], manualGrantHashes: [], manualNextIndex: 0 };
  state.v3MonthlyPromotionRuns.push(november);
  state.v3MonthlyPromotionControl[0].lastCompletedMonth = "2026-11";
  addManualGrade(state, "parent", "CITY", grantMonth);
  const child = state.v3EconomicMembers.find((row) => row._id === "V3_MEMBER:p");
  child.referrerMemberId = "V3_MEMBER:parent";
  state.v3EconomicEvents[0].ancestorMemberIds.push(child.referrerMemberId);
  state.v3ReferralRelations.push({ ...FORMAL, _id: "V3_RELATION:V3_MEMBER:p", memberId: child._id,
    referrerMemberId: child.referrerMemberId, sourceOrderId: "earlier", boundAt: new Date("2026-10-01T00:00:00Z") });
  state.v3FormalPeerAccruals = [];
  const db = database(state);
  const postedAt = new Date("2026-10-31T16:00:00Z");
  db.serverDate = () => postedAt;
  const args = { db, eventId, runtimeContext, now: postedAt };
  await recordFormalTeamSource(args);
  assert.equal((await runFormalDirectWeek(args)).reason, "PREPARING");
  assert.equal((await runFormalDirectWeek(args)).completed, true);
  assert.equal((await postFormalTeamSource(args)).creditCount, 1);
  const team = state.v3FormalSettlementCredits.find((row) => row.type === "TEAM");
  assert.equal(team.settlementDate, "2026-10-28");
  assert.equal(team.settledAt.getTime(), postedAt.getTime());
  const accrue = { db, teamId: team._id, runtimeContext };
  if (grantMonth === "2026-11") {
    assert.deepEqual(await runFormalPeerBatch(args), { accrued: 0, notEligible: 0, pending: 1,
      errorCodes: { V3_PEER_MANUAL_CROSS_PERIOD_UNRESOLVED: 1 } });
    assert.equal(state.v3FormalSettlementCredits.find((row) => row._id === team._id).peerAccrualStatus, "PENDING");
    assert.equal(state.v3FormalPeerAccruals.length, 0);
    return;
  }
  const direct = state.v3FormalSettlementCredits.find((row) => row.type === "DIRECT");
  await assert.rejects(accrueFormalPeer({ ...accrue, teamId: direct._id }), { code: "V3_FORMAL_PEER_TEAM_INVALID" });
  const ledgerEntry = state.v3FormalWalletEntries.find((row) => row.creditId === team._id);
  ledgerEntry.isTestData = true;
  await assert.rejects(accrueFormalPeer(accrue), { code: "V3_FORMAL_PEER_TEAM_INVALID" });
  ledgerEntry.isTestData = false;
  const failingDb = { ...db, runTransaction: (fn) => db.runTransaction((tx) => fn({ collection(name) {
    const collection = tx.collection(name);
    return name === "v3FormalSettlementCredits" ? { ...collection, doc: () => ({ update: async () => { throw new Error("marker failed"); } }) } : collection;
  } })) };
  await assert.rejects(accrueFormalPeer({ ...accrue, db: failingDb }), /marker failed/);
  assert.equal(state.v3FormalPeerAccruals.length, 0);
  assert.deepEqual(await runFormalPeerBatch(args), { accrued: 1, notEligible: 0, pending: 0, errorCodes: {} });
  const [record] = state.v3FormalPeerAccruals;
  assert.equal(record.month, "2026-11");
  assert.equal(record.amountFen, 1125);
  assert.equal(record.beneficiaryMemberId, "V3_MEMBER:parent");
  assert.equal(record.sourceTeamId, team._id);
  assert.deepEqual(await accrueFormalPeer(accrue), { created: false, status: "ACCRUED" });
  assert.equal(state.v3FormalWallets.length, 1);
  assert.equal(state.v3FormalWalletEntries.length, 2);
  assert.equal(state.v3FormalPeerAccruals.length, 1);
  const { monthlyWalletSettlement } = require("../../cloudfunctions/shared/v3-formal-monthly-wallet");
  const end = new Date("2026-11-30T16:00:00Z");
  state.v3ReceiptMonths = [{ ...FORMAL, _id: "V3_RECEIPT_MONTH:2026-11", month: "2026-11", status: "CLOSED", revision: 0, closedAt: end }];
  const argsMonth = { db, month: "2026-11", kind: "PEER", runtimeContext, now: end, operator: "fixture-admin" };
  state.v3FormalPeerAccruals.push({ ...record, _id: "orphan-accrual", sourceTeamId: "missing-team" });
  const quarantined = await monthlyWalletSettlement(argsMonth);
  assert.deepEqual(quarantined.issues, [{sourceId:"orphan-accrual", code:"V3_MONTH_PEER_NOT_RECONCILED"}]);
  assert.equal(quarantined.enabled, false);
  state.v3FormalPeerAccruals.pop();
  const preview = await monthlyWalletSettlement(argsMonth);
  assert.equal(preview.totalFen, 1125);
  assert.deepEqual([preview.rows[0].baseFen, preview.rows[0].rateBps], [2250,5000]);
  const confirmation = { ...argsMonth, expectedDigest: preview.digest, post: true };
  await assert.rejects(monthlyWalletSettlement(confirmation), { code: "V3_MONTH_APPROVAL_REQUIRED" });
  process.env.V3_FORMAL_MONTHLY_WALLET_RELEASE = "enabled";
  try {
    assert.equal((await monthlyWalletSettlement(confirmation)).postedFen, 1125);
    assert.equal((await monthlyWalletSettlement(confirmation)).postedCount, 1);
    assert.equal(state.v3FormalWalletEntries.filter(entry => entry.rewardType === "PEER").length, 1);
    assert.ok(state.v3FormalPeerAccruals[0].monthlyRunId);
  } finally { delete process.env.V3_FORMAL_MONTHLY_WALLET_RELEASE; }
}

async function main() {
  const keys = ["V3_FORMAL_ORDER_RELEASE", "V3_FORMAL_DIRECT_WEEK_RELEASE", "V3_FORMAL_TEAM_WEEK_RELEASE",
    "V3_FORMAL_PEER_ACCRUAL_RELEASE", "TCB_ENV", "SCF_NAMESPACE"];
  const previous = keys.map((key) => process.env[key]);
  try {
    for (const key of keys) delete process.env[key];
    process.env.TCB_ENV = runtimeContext.namespace;
    const state = fixture();
    const args = { db: database(state), eventId, runtimeContext };
    await assert.rejects(recordFormalTeamSource(args), { code: "FORMAL_ENVIRONMENT_REQUIRED" });
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    state.v3MonthlyPromotionRuns[0].status = "APPLYING";
    await assert.rejects(recordFormalTeamSource(args), { code: "V3_GRADE_MONTH_INCOMPLETE" });
    state.v3MonthlyPromotionRuns[0].status = "COMPLETE";
    state.v3GradeEvents[0].isTestData = true;
    await assert.rejects(recordFormalTeamSource(args), { code: "V3_GRADE_HISTORY_UNVERIFIED" });
    state.v3GradeEvents[0].isTestData = false;
    addManualGrade(state, "upper", "PROVINCE");
    state.v3EconomicEvents[0].ancestorMemberIds.push("V3_MEMBER:upper");
    const upperIdentity = state.v3InitialMemberIdentities.find((row) => row._id === "INITIAL_MEMBER:upper");
    delete upperIdentity.isTestData;
    await assert.rejects(recordFormalTeamSource(args), { code: "V3_GRADE_MEMBER_INVALID" });
    assert.equal(state.v3FormalTeamSources.length, 0);
    upperIdentity.isTestData = false;
    const snapshot = await previewFormalTeamSource(args);
    assert.deepEqual(snapshot.recipients, [{ memberId: "V3_MEMBER:p", level: "CITY", amountFen: 2250 },
      { memberId: "V3_MEMBER:upper", level: "PROVINCE", amountFen: 3600 }]);
    assert.equal(snapshot.week, "2026-10-28");
    assert.equal(state.v3FormalTeamSources.length, 0);
    assert.equal((await recordFormalTeamSource(args)).created, true);
    assert.equal((await recordFormalTeamSource(args)).created, false);
    state.v3FormalTeamSources[0].recipients[0].amountFen++;
    await assert.rejects(recordFormalTeamSource(args), { code: "V3_FORMAL_TEAM_SOURCE_CHANGED" });
    assert.equal(state.v3FormalWallets.length, 0);
    state.v3FormalTeamSources[0].recipients[0].amountFen--;
    const post = { ...args, now: new Date("2026-10-28T00:00:00Z") };
    process.env.V3_FORMAL_DIRECT_WEEK_RELEASE = "enabled";
    await assert.rejects(postFormalTeamSource(post), { code: "FORMAL_ENVIRONMENT_REQUIRED" });
    process.env.V3_FORMAL_TEAM_WEEK_RELEASE = "enabled";
    await assert.rejects(postFormalTeamSource(post), { code: "V3_FORMAL_TEAM_WEEK_NOT_READY" });
    assert.equal((await runFormalDirectWeek(post)).reason, "PREPARING");
    assert.equal((await runFormalDirectWeek(post)).completed, true);
    const brokenDb = { ...args.db, runTransaction: (fn) => args.db.runTransaction((tx) => fn({ collection(name) {
      const collection = tx.collection(name);
      if (name !== "v3FormalWallets") return collection;
      return { ...collection, async add() { throw new Error("second recipient write failed"); } };
    } })) };
    await assert.rejects(postFormalTeamSource({ ...post, db: brokenDb }), /second recipient write failed/);
    assert.equal(state.v3FormalSettlementCredits.length, 1);
    assert.equal(state.v3FormalWallets[0].availableBalanceFen, 9000);
    assert.equal(state.v3FormalWalletEntries.length, 1);
    assert.equal(state.v3FormalTeamSources[0].walletPostingStatus, "PENDING");
    state.v3FormalTeamSources.push({ ...state.v3FormalTeamSources[0], _id: "V3_FORMAL_TEAM_SOURCE:0-invalid" });
    assert.deepEqual(await runFormalTeamBatch(post), { processed: 1, failed: 1, errorCodes: { V3_FORMAL_TEAM_SOURCE_INVALID: 1 } });
    assert.equal(state.v3FormalTeamSources[0].postedTotalFen, 5850);
    assert.equal(state.v3FormalTeamSources[1].postingAttempts, 1);
    assert.deepEqual(state.v3FormalSettlementCredits.filter((credit) => credit.type === "TEAM").map((credit) => credit.amountFen), [2250, 3600]);
    assert.deepEqual(state.v3FormalWallets.map((wallet) => wallet.availableBalanceFen), [11250, 3600]);
    assert.deepEqual(await postFormalTeamSource(post), { created: false, creditCount: 2, totalFen: 5850 });
    assert.equal(state.v3FormalWalletEntries.length, 3);
    const missing = fixture();
    const missingDb = database(missing);
    const job = { ...post, db: missingDb };
    const { reconcileFormalTeamWeek } = require("../../cloudfunctions/shared/v3-formal-team-post");
    missing.v3EconomicTasks.push({ ...FORMAL, _id: "V3_TASK:MARKET_FORMAL:"+eventId, kind: "MARKET_FORMAL", eventId, status: "PENDING" });
    await runFormalDirectWeek(job);
    await runFormalDirectWeek(job);
    assert.equal(missing.v3FormalTeamSources.length, 0);
    assert.equal((await reconcileFormalTeamWeek(job)).completed, true);
    assert.equal(missing.v3FormalTeamSources[0].walletPostingStatus, "COMPLETE");
    assert.equal(missing.v3EconomicTasks.at(-1).status, "DONE");
    assert.equal(missing.v3FormalWalletEntries.filter(e => e.rewardType === "TEAM").length, 1);
    await reconcileFormalTeamWeek(job);
    assert.equal(missing.v3FormalWalletEntries.filter(e => e.rewardType === "TEAM").length, 1);
    const selfPurchase = fixture();
    addManualGrade(selfPurchase, "b", "CITY");
    const selfArgs = { ...args, db: database(selfPurchase) };
    assert.deepEqual((await previewFormalTeamSource(selfArgs)).recipients, []);
    selfPurchase.v3EconomicMembers.push({ ...FORMAL, _id: "V3_MEMBER:middle", userId: "middle" });
    selfPurchase.v3InitialMemberIdentities.push({ ...selfPurchase.v3InitialMemberIdentities[0],
      _id: "INITIAL_MEMBER:middle", memberId: "V3_MEMBER:middle", userId: "middle" });
    selfPurchase.v3EconomicMembers[0].referrerMemberId = "V3_MEMBER:middle";
    selfPurchase.v3ReferralRelations[0].referrerMemberId = "V3_MEMBER:middle";
    selfPurchase.v3EconomicEvents[0].ancestorMemberIds.unshift("V3_MEMBER:middle");
    await assert.rejects(recordFormalTeamSource(selfArgs), { code: "V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED" });
    assert.equal(selfPurchase.v3FormalTeamSources.length, 0);
    process.env.V3_FORMAL_PEER_ACCRUAL_RELEASE = "enabled";
    await testPeerAccrual("2026-10");
    await testPeerAccrual("2026-11");
    console.log("Formal TEAM verifies historical grades and settles ready sources once with atomic recipient credits");
    console.log("Formal PEER accrues once in the TEAM posting month and defers unconfirmed manual cross-period cases");
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
}
if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
module.exports = { fixture, addManualGrade };
