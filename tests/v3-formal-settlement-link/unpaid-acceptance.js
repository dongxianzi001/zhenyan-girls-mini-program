const assert = require("node:assert/strict");
const { recordExclusion } = require("../../cloudfunctions/adminOrderApi/unpaid-acceptance");
const orderId = "9361aeef1c36280bcb9c1f7f075a34b3";
const eventId = "ORDER_RECEIVED:" + orderId;
const fund = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const week = "2026-12-02", month = "2026-11";

function fixture() {
  return {
    orders: [{ ...fund, _id: orderId, economicDomain: "V3", orderNo: "fixture284520", status: "RECEIVED", payAmountFen: 45000, goodsAmountFen: 45000 }],
    v3EconomicEvents: [{ ...fund, _id: eventId, orderId, type: "ORDER_RECEIVED", receivedAt: new Date("2026-11-25T11:10:28Z"), amountFen: 45000, ancestorMemberIds: [] }],
    v3FormalTeamSources: [{ ...fund, _id: "V3_FORMAL_TEAM_SOURCE:" + eventId, eventId, week, month, recipients: [], amountFen: 45000, walletPostingStatus: "PENDING" }],
    v3ReceiptWeeks: [{ ...fund, _id: "V3_RECEIPT_WEEK:" + week, week, status: "OPEN", revision: 1, boundaryCount: 0 }],
    v3ReceiptMonths: [{ ...fund, _id: "V3_RECEIPT_MONTH:" + month, month, status: "OPEN", revision: 1 }],
    adminAuditLogs: [], v3FormalSettlementItems: [], v3FormalSettlementCredits: [], v3FormalWalletEntries: [],
    v3LifetimeContributions: [], v3DirectRecruitQualifications: [], v3FormalSettlementRuns: []
  };
}
async function main() {
  const { database } = require("../v3-weekly-source-scan/run");
  for (const mutate of [
    state => { state.v3ReceiptMonths[0].status = "CLOSED"; },
    state => { state.v3ReceiptWeeks[0].status = "CLOSED"; },
    state => { state.v3FormalSettlementCredits.push({ sourceId: eventId }); },
    state => { state.v3EconomicEvents[0].ancestorMemberIds.push("V3_MEMBER:upper"); },
    state => { state.orders[0].economicExclusion = "partial"; }
  ]) {
    const state = fixture(); mutate(state); const before = structuredClone(state);
    await assert.rejects(recordExclusion(database(state), "fixture-admin"), { code: "V3_ACCEPTANCE_CONFLICT" });
    assert.deepEqual(state, before);
  }
  const state = fixture(), db = database(state);
  assert.equal((await recordExclusion(db, "fixture-admin")).created, true);
  assert.equal((await recordExclusion(db, "fixture-admin")).created, false);
  assert.equal(state.orders[0].economicExclusion, state.v3EconomicEvents[0].economicExclusion);
  assert.equal(state.adminAuditLogs.length, 1);
  assert.equal(state.v3ReceiptMonths[0].revision, 1);
  assert.equal(state.v3ReceiptWeeks[0].revision, 1);
  assert.deepEqual(state.v3FormalWalletEntries, []);
  console.log("Unpaid acceptance: atomic exclusion, duplicate, closed periods and conflicting evidence passed");
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { fixture };
