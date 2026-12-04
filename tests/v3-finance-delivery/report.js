// Offline only. All IDs, bank references and balances below are deliberately fictitious.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const { offlineDb } = require("./offline-db");
const { readFinance } = require("../../cloudfunctions/adminRewardApi/finance");
const { formalItemHash } = require("../../cloudfunctions/shared/v3-formal-settlement-link");
const { withdrawalDeadline } = require("../../cloudfunctions/adminRewardApi/withdraw-deadline");
const scope = {domain:"V3",fundDomain:"FORMAL",isTestData:false};
const october = new Date("2026-10-31T12:00:00Z"), november = new Date("2026-11-01T02:00:00Z");
const state = { orders:[], v3FormalPaymentEvidence:[], paymentTransactionClaims:[] };
function payment(id, number, mode) {
  const transactionHash = createHash("sha256").update(number).digest("hex");
  const claimId = "PAYMENT_TX:" + transactionHash, evidenceId = "V3_FORMAL_PAYMENT:" + id;
  const amount = mode === "excluded" ? 45000 : 90000;
  const review = {status:"CONFIRMED", confirmedBy:"offline-operator", confirmedAt:november, reviewVersion:"a".repeat(64), evidenceId};
  const o = { ...scope, economicDomain:"V3", _id:id, orderNo:id, payAmountFen:amount, createdAt:october, status:"PAID",
    paymentReview:review, thirdPartyTransactionNoNormalized:number, paymentDeclaration:{ declaredAt:october, amountFen:mode === "wrong amount" ? 1 : amount,
      thirdPartyTransactionNo:number, thirdPartyTransactionNoNormalized:number }};
  if (mode === "excluded") o.economicExclusion="V3_UNPAID_ACCEPTANCE:"+id;
  if (mode === "missing") { o.status="PAYMENT_REVIEW"; o.economicExclusion=null; }
  state.orders.push(o);
  if (mode !== "missing") state.v3FormalPaymentEvidence.push({...scope,...review,_id:evidenceId,orderId:id,transactionHash,claimId,
    amountFen:amount,bankReceivedDate:"2026-10-31",bankVoucherRef:"offline-slip-"+id});
  if (!state.paymentTransactionClaims.some(r=>r._id===claimId))
    state.paymentTransactionClaims.push({...scope,_id:claimId,orderId:id,status:"ACTIVE",normalizedTransactionNo:number});
}
payment("offline-valid","OFFLINE-1");
payment("offline-284520","OFFLINE-2","excluded");
payment("offline-missing","OFFLINE-3","missing");
payment("offline-wrong","OFFLINE-4","wrong amount");
payment("offline-repeat1","OFFLINE-5");
payment("offline-repeat2","OFFLINE-5");
const credit = {...scope,_id:"offline-national",sourceId:"offline-AB",beneficiaryMemberId:"offline-member",amountFen:30000,
  type:"NATIONAL",status:"SETTLED",poolAFen:10000,poolBFen:20000,settledAt:october,runId:"offline-pools"};
const run = {...scope,_id:"V3_FORMAL_DIRECT_WEEK:2026-10-28",status:"SETTLEMENT_COMPLETE",snapshotVerified:true,
  snapshotDigest:"f".repeat(64),completedAt:october,settlementDate:"2026-10-28",itemCount:41,itemHashes:[]};
const items = Array.from({length:41},(_,index)=>{
  const item = {...scope,_id:"offline-item-"+index,index,runId:run._id,type:"DIRECT",beneficiaryMemberId:"offline-member",
    rewardId:"offline-direct-"+index,sourceEvidenceHash:"offline-hash-"+index,sourceId:"offline-event-"+index,ruleVersion:"offline",amountFen:100};
  item.itemHash=formalItemHash(item,run.snapshotDigest);run.itemHashes.push(item.itemHash);return item;
});
const entry = (_id,type,amountFen,beforeAvailableFen,afterAvailableFen,beforeFrozenFen,afterFrozenFen,createdAt,extra) =>
  ({...scope,_id,type,memberId:"offline-member",amountFen,beforeAvailableFen,afterAvailableFen,beforeFrozenFen,afterFrozenFen,createdAt,...extra});
Object.assign(state,{
  v3FormalWallets:[{...scope,_id:"offline-wallet",availableBalanceFen:20000,frozenBalanceFen:0}],
  v3FormalSettlementCredits:[credit],v3FormalSettlementItems:items,
  v3FormalSettlementRuns:[run,{...scope,_id:"offline-pools",kind:"NATIONAL",month:"2026-09",approvedAt:october,
    pools:{poolAFen:10000,poolBFen:20000,unallocatedAFen:0,unallocatedBFen:0}}],
  v3FormalTeamSources:[{...scope,_id:"offline-team",orderId:"offline-valid",week:"2026-10-28",createdAt:october,recipients:[{memberId:"offline-member",amountFen:500}]}],
  v3FormalPeerAccruals:[{...scope,_id:"offline-peer",sourceTeamId:"offline-team",month:"2026-10",createdAt:october,beneficiaryMemberId:"offline-member",amountFen:250}],
  v3FormalWalletEntries:[
    entry("credit","REWARD_CREDIT",30000,0,30000,undefined,undefined,october,{creditId:credit._id,rewardType:"NATIONAL"}),
    entry("freeze","WITHDRAW_FREEZE",10000,30000,20000,0,10000,october,{requestId:"payment"}),
    entry("freeze2","WITHDRAW_FREEZE",10000,20000,10000,10000,20000,october,{requestId:"rejection"}),
    entry("release","WITHDRAW_RELEASE",10000,10000,20000,20000,10000,october,{requestId:"rejection"}),
    entry("paid","WITHDRAW_COMPLETE",10000,20000,20000,10000,0,november,{requestId:"payment"})],
  v3FormalWithdrawRequests:[{...scope,_id:"payment",memberId:"offline-member",amountFen:10000,status:"PAID",createdAt:october,freezeEntryId:"freeze",
    finalEntryId:"paid",externalPaidAt:october,paidAt:november,externalPaidAmountFen:10000,externalPaymentReference:"offline-bank",evidenceRef:"offline-slip"},
    {...scope,_id:"rejection",amountFen:10000,status:"REJECTED",createdAt:october,freezeEntryId:"freeze2",finalEntryId:"release"},
    {...scope,_id:"pending",amountFen:11000,status:"UNDER_REVIEW",createdAt:november},
    {...scope,_id:"test-pending",isTestData:true,amountFen:99000,status:"PENDING",createdAt:november}]
});
async function main() {
  const db = offlineDb(state), read = args => readFinance(db,args);
  const { readReport,workbook } = await import("../../admin-web/src/utils/finance-report.js");
  const report = async month => readReport(month,read,(await read({month,action:"financeMonthlyReport"})).opening,true,()=>true);
  const oct = await report("2026-10"), nov = await report("2026-11");
  assert.deepEqual(oct.summary.map(r=>r.amountFen),[90000,34850,30000,10000]);
  assert.deepEqual(nov.summary.map(r=>r.amountFen),[0,0,0,0]);
  assert.equal(oct.sheets.length,12);
  const sheet=(r,name)=>r.sheets.find(s=>s[0]===name)[2];
  assert.equal(sheet(oct,"收款明细")[0].bankVoucherRef,"offline-slip-offline-valid");
  const reviews=Object.fromEntries(sheet(nov,"订单核款明细").map(r=>[r._id,r.resultText]));
  assert.equal(reviews["offline-284520"],"非经营订单");
  assert.match(reviews["offline-missing"],/缺少正式核款凭据/);
  assert.match(reviews["offline-wrong"],/金额不符/);
  assert.match(reviews["offline-repeat1"],/重复/);
  assert.match(reviews["offline-repeat2"],/重复/);
  assert.equal(sheet(oct,"奖励计提明细").length,45);
  const metrics = Object.fromEntries(sheet(oct,"月度发生额").map(r=>[r.label,r.amountFen]));
  assert.deepEqual([metrics["本月冻结"],metrics["本月解冻"],metrics["本月内部登记付款"]],[20000,10000,0]);
  assert.equal(metrics["入钱包组成 · NATIONAL"],30000);
  assert.equal(sheet(nov,"月度发生额").find(r=>r.label==="本月内部核验通过").amountFen,90000);
  const [posted]=sheet(oct,"正式结算明细");
  assert.equal(posted.poolAFen+posted.poolBFen,posted.amountFen);assert.equal(posted.entryId,"credit");
  assert.equal(sheet(oct,"冻结与解冻明细").length,3);
  assert.deepEqual(sheet(oct,"每日银行收付"),[{day:"2026-10-31",receivedFen:90000,paidFen:10000}]);
  assert.deepEqual(sheet(oct,"月末余额汇总"),[{openingAvailableFen:0,openingFrozenFen:0,creditFen:30000,freezeFen:20000,
    releaseFen:10000,paidLedgerFen:0,closingAvailableFen:20000,closingFrozenFen:10000}]);
  const [end]=sheet(nov,"月末余额汇总");assert.deepEqual([end.openingAvailableFen,end.openingFrozenFen,end.closingAvailableFen,end.closingFrozenFen],[20000,10000,20000,0]);
  const overview=await read({action:"financeOverview"});
  assert.deepEqual([overview.paymentReviews,overview.paymentReviewFen,overview.withdrawalReviews,overview.withdrawalReviewFen],[1,90000,1,11000]);
  for(const [from,to] of [["2026-09-30","2026-10-10"],["2026-11-27","2026-12-02"],["2026-12-31","2027-01-06"]])
    assert.equal(withdrawalDeadline(new Date(from+"T12:00:00+08:00")).toISOString(),to+"T15:59:59.000Z");
  assert.equal(withdrawalDeadline(new Date("2027-12-31T12:00:00+08:00")),null);
  const fs = require("node:fs");
  const memberText=fs.readFileSync(path.resolve("miniprogram/pages/wallet/index.js"),"utf8");
  const adminText=fs.readFileSync(path.resolve("admin-web/src/views/WithdrawalsPage.vue"),"utf8");
  for(const status of ["PENDING","UNDER_REVIEW","APPROVED","PAYING","PAYMENT_FAILED","RETURNED","REJECTED","PAID","CANCELLED"]) {
    const label = memberText.match(new RegExp(status + ': "([^"]+)"'))?.[1];
    assert.ok(label && adminText.includes('{ value: "'+status+'", label: "'+label+'" }'),status);
  }
  if (process.argv[2]) {
    const {default:write}=await import(require("node:url").pathToFileURL(createRequire(path.resolve("admin-web/package.json")).resolve("write-excel-file/node")).href);
    const sheets=workbook(oct);
    await write(sheets.map(s=>s.data),{sheets:sheets.map(s=>s.sheet),columns:sheets.map(s=>s.columns),filePath:process.argv[2]});
  }
  const proof=state.v3FormalPaymentEvidence[0];
  const archived=proof.bankVoucherRef;
  delete proof.bankVoucherRef;
  assert.equal((await report("2026-10")).summary[0].amountFen,0);
  proof.bankVoucherRef=archived;
  proof.bankReceivedDate="2026-10-99";
  assert.equal((await report("2026-10")).summary[0].amountFen,0);
  proof.bankReceivedDate="2026-10-31";
  state.v3FormalSettlementItems[0].amountFen++;
  await assert.rejects(report("2026-10"),/快照不符/);
  console.log("Offline October/November reconciliation passed: bank in 90000, accrual 34850, wallet credit 30000, bank paid 10000 fen. 12 sheets, 41 DIRECT items, exclusions, working days and corruption detection.");
}
main().catch(e=>{console.error(e);process.exitCode=1});
