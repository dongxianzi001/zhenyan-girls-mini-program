const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const Module = require("node:module");
const { database } = require("../v3-weekly-source-scan/run");
const { fixture, addManualGrade } = require("./team-source");
const { recordFormalTeamSource } = require("../../cloudfunctions/shared/v3-formal-team-source");
const { closeFormalReceiptMonth } = require("../../cloudfunctions/shared/v3-formal-receipt-fence");
const { previewFormalNationalMonth } = require("../../cloudfunctions/shared/v3-formal-national-preview");

const FORMAL = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const runtimeContext = { namespace: "cloud1-d0gg4j781065160fc" };
const now = new Date("2026-10-31T16:00:00Z");

function changeQuantity(order, event, proof, quantity) {
  const amountFen = 45000 * quantity;
  Object.assign(order, { goodsAmountFen: amountFen, payAmountFen: amountFen,
    items: [{ productType: "PACKAGE", priceFen: 45000, quantity, subtotalFen: amountFen }] });
  event.amountFen = proof.amountFen = amountFen;
}

async function main() {
  const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_ORDER_RELEASE", "V3_FORMAL_NATIONAL_PREVIEW", "V3_FORMAL_WALLET_RELEASE"];
  const previous = keys.map((key) => process.env[key]);
  try {
    for (const key of keys) delete process.env[key];
    process.env.TCB_ENV = runtimeContext.namespace;
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    const state = fixture();
    addManualGrade(state, "upper", "PROVINCE");
    const [order] = state.orders;
    const [event] = state.v3EconomicEvents;
    const [proof] = state.v3FormalPaymentEvidence;
    event.ancestorMemberIds.push("V3_MEMBER:upper");
    changeQuantity(order, event, proof, 250);
    const otherId = "other";
    const otherMember = "V3_MEMBER:other";
    state.v3EconomicMembers.push({ ...FORMAL, _id: otherMember, userId: otherId, referrerMemberId: "V3_MEMBER:upper" });
    state.v3InitialMemberIdentities.push({ ...state.v3InitialMemberIdentities[0],
      _id: `INITIAL_MEMBER:${otherId}`, userId: otherId, memberId: otherMember });
    state.v3ReferralRelations.push({ ...state.v3ReferralRelations[0], _id: `V3_RELATION:${otherMember}`, memberId: otherMember,
      referrerMemberId: "V3_MEMBER:upper", sourceOrderId: otherId });
    const txnNo = "NATIONAL-FIXTURE-OTHER";
    const transactionHash = createHash("sha256").update(txnNo).digest("hex");
    const otherProof = { ...proof, _id: `V3_FORMAL_PAYMENT:${otherId}`, orderId: otherId, transactionHash, claimId: `PAYMENT_TX:${transactionHash}` };
    const otherOrder = { ...order, _id: otherId, buyerMemberId: otherMember, buyerUserId: otherId, thirdPartyTransactionNoNormalized: txnNo,
      paymentReview: { ...order.paymentReview, evidenceId: otherProof._id } };
    const otherEvent = { ...event, _id: `ORDER_RECEIVED:${otherId}`, orderId: otherId, buyerMemberId: otherMember, buyerUserId: otherId,
      ancestorMemberIds: ["V3_MEMBER:upper"] };
    changeQuantity(otherOrder, otherEvent, otherProof, 20);
    state.orders.push(otherOrder);
    state.v3EconomicEvents.push(otherEvent, { ...FORMAL, _id: "ORDER_RECEIVED:next-month", orderId: "next-month", receivedAt: now });
    state.v3FormalPaymentEvidence.push(otherProof);
    state.v3ReceiptMonths = [{ ...FORMAL, _id: "V3_RECEIPT_MONTH:2026-10", month: "2026-10", status: "OPEN", revision: 2 }];
    const db = database(state);
    const args = { db, month: "2026-10", now, runtimeContext };
    await assert.rejects(previewFormalNationalMonth(args), { code: "FORMAL_ENVIRONMENT_REQUIRED" });
    process.env.V3_FORMAL_NATIONAL_PREVIEW = "enabled";
    await assert.rejects(previewFormalNationalMonth(args), { code: "V3_FORMAL_N_MONTH_NOT_FENCED" });
    await assert.rejects(closeFormalReceiptMonth({ ...args, expectedRevision: 1 }), { code: "V3_FORMAL_MONTH_COUNT_MISMATCH" });
    await assert.rejects(closeFormalReceiptMonth({ ...args, expectedRevision: 2, now: new Date(now.getTime() - 1) }),
      { code: "V3_RECEIPT_MONTH_NOT_ENDED" });
    assert.equal((await closeFormalReceiptMonth({ ...args, expectedRevision: 2 })).closed, true);
    assert.equal((await closeFormalReceiptMonth({ ...args, expectedRevision: 2 })).reason, "ALREADY_CLOSED");
    await assert.rejects(previewFormalNationalMonth(args), { code: "V3_FORMAL_N_MARKET_PENDING" });
    for (const row of [event, otherEvent]) {
      await recordFormalTeamSource({ db, eventId: row._id, runtimeContext });
      state.v3EconomicTasks.push({ ...FORMAL, _id: `V3_TASK:MARKET_FORMAL:${row._id}`, eventId: row._id, kind: "MARKET_FORMAL", status: "DONE" });
    }
    const excluded = fixture(), excludedEvent = excluded.v3EconomicEvents[0];
    excluded.v3ReferralRelations = [];
    delete excluded.v3EconomicMembers[0].referrerMemberId;
    excludedEvent.ancestorMemberIds = [];
    const excludedDb = database(excluded);
    await recordFormalTeamSource({ db: excludedDb, eventId: excludedEvent._id, runtimeContext });
    const auditId = "V3_UNPAID_ACCEPTANCE:" + excludedEvent.orderId;
    excluded.v3ReceiptMonths = [{ ...FORMAL, _id:"V3_RECEIPT_MONTH:2026-10", month:"2026-10", status:"CLOSED", closedAt: now, revision:1 }];
    excluded.v3EconomicTasks.push({ ...FORMAL, _id:"V3_TASK:MARKET_FORMAL:"+excludedEvent._id, eventId:excludedEvent._id, kind:"MARKET_FORMAL",status:"DONE" });
    const excludedArgs = { ...args, db:excludedDb };
    assert.deepEqual((await previewFormalNationalMonth(excludedArgs)).poolAFen, 450);
    excluded.orders[0].economicExclusion = auditId;
    await assert.rejects(previewFormalNationalMonth(excludedArgs));
    excluded.v3EconomicEvents[0].economicExclusion = auditId;
    excluded.adminAuditLogs = [{ ...FORMAL, _id:auditId, action:"CONFIRM_UNPAID_ACCEPTANCE",orderId:excludedEvent.orderId,
      amountFen:45000,operator:"fixture",createdAt:now }];
    const omitted = await previewFormalNationalMonth(excludedArgs);
    assert.deepEqual([omitted.salesFen,omitted.excludedCount,omitted.poolAFen,omitted.poolBFen],[0,1,0,0]);
    const original = structuredClone(state);
    const result = await previewFormalNationalMonth(args);
    assert.equal(result.eventCount, 2);
    assert.equal(result.salesFen, 12150000);
    assert.deepEqual(result.members.map((row) => [row.memberId, row.monthlyPerformanceFen]), [["V3_MEMBER:p", 11250000], ["V3_MEMBER:upper", 12150000]]);
    assert.deepEqual(result.allocations.map((row) => [row.poolAFen, row.poolBFen]), [[60750, 58413], [60750, 63087]]);
    assert.equal(result.status, "PREVIEW_ONLY");
    assert.deepEqual(state, original);
    assert.match(result.snapshotDigest, /^[a-f0-9]{64}$/);
    const traced = await previewFormalNationalMonth({ ...args, includeSources: true });
    assert.equal(traced.snapshotDigest, result.snapshotDigest);
    assert.equal(traced.sources.length, result.eventCount);
    assert.equal(traced.sources.reduce((sum, row) => sum + row.amountFen, 0), result.salesFen);
    for (const member of result.members) {
      assert.equal(traced.sources.filter((row) => row.marketMemberIds.includes(member.memberId))
        .reduce((sum, row) => sum + row.amountFen, 0), member.monthlyPerformanceFen);
    }
    assert.deepEqual(state, original);
    state.v3FormalTeamSources[0].isTestData = true;
    await assert.rejects(previewFormalNationalMonth(args), { code: "V3_FORMAL_N_MARKET_INVALID" });
    state.v3FormalTeamSources[0].isTestData = false;
    const empty = structuredClone(state);
    empty.v3EconomicEvents = [];
    empty.v3ReceiptMonths[0].revision = 0;
    const zero = await previewFormalNationalMonth({ ...args, db: database(empty) });
    assert.deepEqual([zero.salesFen, zero.poolAFen, zero.poolBFen, zero.allocations], [0, 0, 0, []]);
    assert.equal(state.v3FormalWallets.length, 0);

    let authorized = false;
    const requireOriginal = Module.prototype.require;
    let api;
    try {
      Module.prototype.require = function (name) {
        if (name === "wx-server-sdk") return { init() {}, database: () => db };
        if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: authorized, identity: { uid: "test-admin" } }) };
        return requireOriginal.apply(this, arguments);
      };
      api = require("../../cloudfunctions/adminRewardApi/index.js");
    } finally { Module.prototype.require = requireOriginal; }
    const apiCall = (action, month = args.month) => api.main({ action, month }, runtimeContext);
    assert.equal((await apiCall("previewFormalNationalMonth")).code, "ADMIN_FORBIDDEN");
    authorized = true;
    process.env.V3_FORMAL_ADMIN_RELEASE = "enabled";
    try {
      const future = await api.main({ action:"previewMonthlyWalletSettlement",month:"2099-12",kind:"PEER" }, runtimeContext);
      assert.equal(future.code,"V3_MONTH_NOT_ENDED");
      assert.match(future.message,/自然月尚未结束/);
    } finally { delete process.env.V3_FORMAL_ADMIN_RELEASE; }
    assert.equal((await apiCall("previewFormalNationalMonth", "2026-13")).code, "INVALID_REQUEST");
    assert.equal((await apiCall("previewFormalNationalMonth")).data.snapshotDigest, result.snapshotDigest);
    assert.equal((await apiCall("postV3NationalSimulation")).code, "INVALID_REQUEST");
    const { monthlyWalletSettlement } = require("../../cloudfunctions/shared/v3-formal-monthly-wallet");
    const settlement = { ...args, kind: "NATIONAL", operator: "fixture-admin" };
    const preview = await monthlyWalletSettlement(settlement);
    assert.equal(preview.totalFen, result.poolAFen + result.poolBFen);
    const confirm = { ...settlement, expectedDigest: preview.digest, post: true };
    await assert.rejects(monthlyWalletSettlement(confirm), { code: "V3_MONTH_APPROVAL_REQUIRED" });
    process.env.V3_FORMAL_MONTHLY_WALLET_RELEASE = "enabled";
    try {
      await assert.rejects(monthlyWalletSettlement({ ...confirm, expectedDigest: "changed" }), { code: "V3_MONTH_APPROVAL_REQUIRED" });
      assert.equal((await monthlyWalletSettlement(confirm)).status, "COMPLETE");
      assert.equal((await monthlyWalletSettlement(confirm)).postedFen, preview.totalFen);
      const run = state.v3FormalSettlementRuns.find(row => row.kind === "NATIONAL");
      assert.deepEqual(run.pools, preview.pools);
      assert.deepEqual(state.adminAuditLogs.map(a => a.action), ["APPROVE_FORMAL_MONTH","COMPLETE_FORMAL_MONTH"]);
      state.v3EconomicTasks.find(row => row.kind === "MARKET_FORMAL").status = "PENDING";
      const blocked = await monthlyWalletSettlement(settlement);
      assert.equal(blocked.issues[0].orderId, event.orderId);
      assert.equal(blocked.enabled, false);
      await assert.rejects(monthlyWalletSettlement(confirm), {code:"V3_MONTH_SOURCES_BLOCKED"});
      state.v3EconomicTasks.find(row => row.kind === "MARKET_FORMAL").status = "DONE";
      assert.equal(run.pools.unallocatedAFen + run.pools.unallocatedBFen, 0);
      const emptyPool = fixture();
      const emptyDb = database(emptyPool);
      const scoped = { ...settlement, db: emptyDb };
      emptyPool.v3ReceiptMonths = [{ ...FORMAL, _id: "V3_RECEIPT_MONTH:2026-10", month: "2026-10", status: "CLOSED", closedAt: now, revision: 1 }];
      await recordFormalTeamSource({ ...scoped, eventId: event._id });
      emptyPool.v3EconomicTasks.push({ ...FORMAL, _id: "V3_TASK:MARKET_FORMAL:"+event._id, eventId: event._id, kind:"MARKET_FORMAL", status:"DONE" });
      const none = await monthlyWalletSettlement(scoped);
      const final = await monthlyWalletSettlement({ ...scoped, post:true, expectedDigest:none.digest });
      assert.deepEqual([final.status, final.postedFen, final.pools.unallocatedAFen, final.pools.unallocatedBFen], ["COMPLETE", 0, 450, 450]);
      assert.deepEqual(emptyPool.v3FormalSettlementRuns[0].pools, final.pools);
      assert.equal(emptyPool.v3FormalWalletEntries.length, 0);
      assert.equal(state.v3FormalWalletEntries.length, 2);
      assert.deepEqual(state.v3FormalWalletEntries.map(r => r.amountFen).sort((a,b) => a-b), result.allocations.map(r => r.totalFen).sort((a,b) => a-b));
    } finally { delete process.env.V3_FORMAL_MONTHLY_WALLET_RELEASE; }
    console.log("Formal national preview verifies receipts, separate market weights, exact pools, boundary, isolation and admin access");
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
