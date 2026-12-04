const {check,token}=require("./team-read");
const {pageNumber}=require("./team-query");
const cmp=(a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b));
const physical={
  DIRECT:["v3EconomicEvents","receivedAt","sourceId"],
  TEAM:["v3EconomicEvents","receivedAt","sourceId"],
  PEER:["v3FormalSettlementCredits","settledAt","sourceTeamId"],
  NATIONAL:["v3FormalWalletEntries","createdAt","entryId"]
};
// Use the validated source set; a ledger row alone does not establish entitlement.
// Read only the requested slices from each underlying source collection, ordered by its legal business timestamp.
async function sourcePage(run,root,money,params,member,week,month) {
  const page=pageNumber(params.page), size=15, offset=(page-1)*size;
  const facts=(money?.rows||[]).filter(r=>(!params.type||r.type===params.type)&&(!member||r.sourceMember===member.id)&&
    (params.range==="week"?r.week===week:params.range==="month"?r.month===month:true));
  const buckets=new Map();
  const key=r=>r[physical[r.type][2]];
  const compare=(a,b)=>+b.at-+a.at || cmp(a.type,b.type) || cmp(key(a),key(b));
  facts.sort(compare);
  const previous=facts[offset-1];
  const changed=Boolean(page>1 && params.after && (!previous || params.after!==token(root._id,previous.type+"/"+previous.sourceId)));
  const selected=changed?[]:facts.slice(offset,offset+size);
  const wanted=new Set(selected);
  for (const r of facts) {
    if (!buckets.has(r.type)) buckets.set(r.type,[]);
    buckets.get(r.type).push(r);
  }
  const reads=[];
  for (const [type,rows] of buckets) {
    const [table,dateField]=physical[type];
    // Bound command size even for long histories.
    for (let i=0;i<rows.length;i+=100) {
      const chunk=rows.slice(i,i+100), first=chunk.findIndex(r=>wanted.has(r));
      if (first<0) continue;
      const length=chunk.filter(r=>wanted.has(r)).length;
      const filter={domain:"V3",fundDomain:"FORMAL",isTestData:false,_id:{$in:chunk.map(key)}};
      if(type==="DIRECT"||type==="TEAM") filter.ancestorMemberIds=root._id;
      if(type==="NATIONAL") filter.memberId=root._id;
      reads.push(run(table,[{$match:filter},{$sort:{[dateField]:-1,_id:1}},{$skip:first},{$limit:length},
        {$project:{_id:1,at:"$"+dateField}}]).then(found=>{
          check(found.length===length && found.every((r,j)=>r._id===key(chunk[first+j]) && +r.at===+chunk[first+j].at));
        }));
    }
  }
  await Promise.all(reads);
  return {selected,total:facts.length,page,hasMore:offset+size<facts.length,changed};
}
module.exports={sourcePage};

