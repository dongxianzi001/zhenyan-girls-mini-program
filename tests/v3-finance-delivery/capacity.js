const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { fixture } = require("../v3-formal-settlement-link/team-source");
const { offlineDb } = require("./offline-db");
const { prepareFormalDirectWeek } = require("../../cloudfunctions/shared/v3-formal-direct-week");
const { postFormalDirectSettlementItem } = require("../../cloudfunctions/shared/v3-formal-wallet-credit");
const { previewFormalNationalMonth } = require("../../cloudfunctions/shared/v3-formal-national-preview");
const { monthlyWalletSettlement } = require("../../cloudfunctions/shared/v3-formal-monthly-wallet");
const { recordFormalTeamSource } = require("../../cloudfunctions/shared/v3-formal-team-source");
const formal = {domain:"V3",fundDomain:"FORMAL",isTestData:false};
const runtimeContext={namespace:"cloud1-d0gg4j781065160fc"};
async function run(n, allReferred = false) {
  const state=fixture(), now=new Date("2026-10-31T17:00:00Z");
  const [order]=state.orders,[event]=state.v3EconomicEvents,[proof]=state.v3FormalPaymentEvidence;
  const positiveAmount=11250000;
  Object.assign(order,{goodsAmountFen:positiveAmount,payAmountFen:positiveAmount,items:[{...order.items[0],quantity:250,subtotalFen:positiveAmount}]});
  proof.amountFen=event.amountFen=positiveAmount;
  state.v3EconomicMembers.push({...formal,_id:"V3_MEMBER:alone",userId:"alone"});
  state.v3InitialMemberIdentities.push({...state.v3InitialMemberIdentities[0],_id:"INITIAL_MEMBER:alone",memberId:"V3_MEMBER:alone",userId:"alone"});
  for(let i=1;i<n;i++){
    const id="offline-"+i, number="FIXTURE-"+i, digest=createHash("sha256").update(number).digest("hex");
    const evidenceId="V3_FORMAL_PAYMENT:"+id;
    state.orders.push({...order,_id:id,buyerUserId:allReferred ? order.buyerUserId : "alone",buyerMemberId:allReferred ? order.buyerMemberId : "V3_MEMBER:alone",goodsAmountFen:45000,payAmountFen:45000,
      items:[{...order.items[0],quantity:1,subtotalFen:45000}],thirdPartyTransactionNoNormalized:number,paymentReview:{...order.paymentReview,evidenceId}});
    state.v3EconomicEvents.push({...event,_id:"ORDER_RECEIVED:"+id,orderId:id,buyerUserId:allReferred ? event.buyerUserId : "alone",buyerMemberId:allReferred ? event.buyerMemberId : "V3_MEMBER:alone",ancestorMemberIds:allReferred ? event.ancestorMemberIds : [],amountFen:45000});
    state.v3FormalPaymentEvidence.push({...proof,_id:evidenceId,orderId:id,amountFen:45000,transactionHash:digest,claimId:"PAYMENT_TX:"+digest});
  }
  Object.assign(state.v3ReceiptWeeks[0],{status:"CLOSED",revision:n,closedAt:now});
  state.v3ReceiptMonths=[{...formal,_id:"V3_RECEIPT_MONTH:2026-10",month:"2026-10",status:"CLOSED",revision:n,closedAt:now}];
  for(const e of state.v3EconomicEvents)state.v3EconomicTasks.push({...formal,_id:"V3_TASK:MARKET_FORMAL:"+e._id,eventId:e._id,kind:"MARKET_FORMAL",status:"DONE"});
  const db=offlineDb(state,now), args={db,now,settlementDate:"2026-10-28",runtimeContext,month:"2026-10"};
  const count=name=>db.tables.get(name)?.size||0;
  assert.equal((await prepareFormalDirectWeek(args)).complete,false);
  assert.equal(count("v3FormalSettlementCredits"),0);
  // Interrupt after the first durable page; an invalid source on the next page must not advance its cursor.
  const header=db.tables.get("v3FormalSettlementItems").get("V3_FORMAL_SCAN:DIRECT:2026-10-28");
  const next=[...db.tables.get("v3EconomicEvents").keys()].sort().find(id=>id>header.after);
  const changed=db.tables.get("v3EconomicEvents").get(next), original=changed.amountFen;
  changed.amountFen++;
  await assert.rejects(prepareFormalDirectWeek(args));
  assert.equal(db.tables.get("v3FormalSettlementItems").get(header._id).after,header.after);
  changed.amountFen=original;
  const closedWeek=db.tables.get("v3ReceiptWeeks").get("V3_RECEIPT_WEEK:2026-10-28");
  closedWeek.revision++;
  await assert.rejects(prepareFormalDirectWeek(args),{code:"V3_FORMAL_SCAN_CONFLICT"});
  closedWeek.revision--;
  assert.equal(count("v3FormalWalletEntries"),0);
  let direct; do {direct=await prepareFormalDirectWeek({...args,maxItems:100})} while(!direct.complete);
  const itemCount = allReferred ? n : 1;
  const directTotal = 2250000 + (itemCount-1)*9000;
  assert.equal(direct.itemCount,itemCount);
  for (let i=0;i<itemCount;i++) {
    const post={db,runId:direct.runId,itemId:direct.runId+":ITEM:"+i,postingIndex:i};
    await postFormalDirectSettlementItem(post);
    if (i === 0 || i === itemCount-1) await postFormalDirectSettlementItem(post);
  }
  assert.equal(count("v3FormalSettlementCredits"),itemCount);
  assert.equal([...db.tables.get("v3FormalSettlementCredits").values()].reduce((sum,row)=>sum+row.amountFen,0),directTotal);
  for(const e of state.v3EconomicEvents)await recordFormalTeamSource({...args,eventId:e._id});
  const { runFormalDirectWeek } = require("../../cloudfunctions/shared/v3-formal-direct-coordinator");
  const { reconcileFormalTeamWeek } = require("../../cloudfunctions/shared/v3-formal-team-post");
  assert.equal((await runFormalDirectWeek(args)).completed,true);
  let team = await reconcileFormalTeamWeek({...args,limit:50});
  assert.equal(team.completed,false);
  assert.equal(count("v3FormalWalletEntries"),itemCount);
  do { team = await reconcileFormalTeamWeek({...args,limit:50}); } while (!team.completed);
  assert.equal(team.checkedCount,n);
  const teamEntries = [...db.tables.get("v3FormalWalletEntries").values()].filter(r=>r.rewardType==="TEAM");
  const teamTotal = 562500 + (itemCount-1)*2250;
  assert.equal(teamEntries.length,itemCount);
  assert.equal(teamEntries.reduce((sum,row)=>sum+row.amountFen,0),teamTotal);
  let progress;do{progress=await previewFormalNationalMonth({...args,prepare:true})}while(!progress.complete);
  assert.equal(progress.checked,n);
  const national=await previewFormalNationalMonth(args);
  assert.equal(national.eventCount,n);assert.equal(national.salesFen,positiveAmount+45000*(n-1));
  const budget=Math.floor(national.salesFen/100);
  assert.deepEqual([national.poolAFen,national.poolBFen],[budget,budget]);
  const request={...args,kind:"NATIONAL",operator:"offline-admin"};
  const preview=await monthlyWalletSettlement(request);
  const approved={...request,post:true,expectedDigest:preview.digest};
  assert.equal((await monthlyWalletSettlement(approved)).postedFen,budget*2);
  await monthlyWalletSettlement(approved);
  assert.equal(count("v3FormalWalletEntries"),itemCount*2+1);
  console.log(n+" receipts, "+itemCount+" positive DIRECT and TEAM items each: DIRECT "+directTotal+" fen; TEAM "+teamTotal+" fen; NATIONAL "+budget+" + "+budget+" fen, one credit each, interrupted page recovered.");
}
Object.assign(process.env,{TCB_ENV:runtimeContext.namespace,V3_FORMAL_ORDER_RELEASE:"enabled",V3_FORMAL_DIRECT_WEEK_RELEASE:"enabled",V3_FORMAL_TEAM_WEEK_RELEASE:"enabled",V3_FORMAL_NATIONAL_PREVIEW:"enabled",V3_FORMAL_MONTHLY_WALLET_RELEASE:"enabled"});
(async()=>{await run(5000);await run(5001);await run(5001,true)})().catch(e=>{console.error(e);process.exitCode=1});
