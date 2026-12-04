// Local fixture generation; only plain TEST_ONLY replay inputs leave this process.
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {fixture}=require("../../v3-formal-settlement-link/team-source");
const {database}=require("../../v3-weekly-source-scan/run");
const {recordFormalTeamSource}=require("../../../cloudfunctions/shared/v3-formal-team-source");
async function main(target) {
  const source=JSON.parse(fs.readFileSync(path.join(target,"pending.json"),"utf8"));
  const repeat=["orders","v3FormalPaymentEvidence","v3EconomicEvents","v3FormalTeamSources","v3LifetimeContributions"];
  const scenario="volume120";
  const rows=[];
  const append=(table,row)=>rows.push({_id:[scenario,table,row._id].join("/"),acceptanceTag:"TEST_ONLY",scenario,table,row});
  const ctx={namespace:"cloud1-d0gg4j781065160fc"};
  Object.assign(process.env,{TCB_ENV:ctx.namespace,SCF_NAMESPACE:ctx.namespace,V3_FORMAL_ORDER_RELEASE:"enabled"});
  const sample=fixture();
  for (const table of ["v3EconomicMembers","v3ReferralRelations","v3InitialMemberIdentities"])
    for(const row of sample[table]) append(table,table==="v3EconomicMembers"?{...row,lifetimePerformanceFen:row.userId==="p"?120*45000:0}:row);
  for (const d of source.filter(d=>d.table==="users")) append(d.table,d.row);
  for(let i=1;i<=120;i++){
    const state=structuredClone(sample),order=state.orders[0],event=state.v3EconomicEvents[0],proof=state.v3FormalPaymentEvidence[0];
    order._id="TEST_ONLY_ord_"+String(i).padStart(4,"0");order.thirdPartyTransactionNoNormalized=order._id.toUpperCase();
    event.orderId=order._id;event._id="ORDER_RECEIVED:"+order._id;
    proof._id="V3_FORMAL_PAYMENT:"+order._id;proof.orderId=order._id;
    proof.transactionHash=crypto.createHash("sha256").update(order.thirdPartyTransactionNoNormalized).digest("hex");
    proof.claimId="PAYMENT_TX:"+proof.transactionHash;order.paymentReview.evidenceId=proof._id;
    await recordFormalTeamSource({db:database(state),eventId:event._id,runtimeContext:ctx});
    for(const table of repeat.slice(0,4)) append(table,state[table][0]);
    append("v3LifetimeContributions",{...source.find(d=>d.table==="v3LifetimeContributions").row,
      memberId:"V3_MEMBER:p",_id:"V3_L:"+event._id+":V3_MEMBER:p",eventId:event._id,amountFen:45000});
  }
  for(let i=0;i<rows.length;i+=25) fs.writeFileSync(path.join(target,"volume-"+i+".json"),
    JSON.stringify(rows.slice(i,i+25),function(k,v){return this[k] instanceof Date?{$date:+this[k]}:v}));
}
main(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1});

