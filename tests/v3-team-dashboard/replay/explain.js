// Read-only plans for the same leading predicates and page sort used by the cloud benchmark.
const fs=require("node:fs"),{execFileSync}=require("node:child_process");
const relation="teamV2TestOnlyRelations", replay="teamV2TestOnlyReplay";
const root="V3_MEMBER:TEST_ONLY_5000_00000";
const base={domain:"V3",fundDomain:{$ne:"FORMAL"},isTestData:{$ne:false}};
const probes={
  direct:[relation,{...base,referrerMemberId:root},{boundAt:-1,_id:1}],
  membersPage:[relation,{...base,referrerMemberId:{$in:[root,...Array.from({length:10},(_,i)=>root.slice(0,-5)+String(i+1).padStart(5,"0"))]}},{boundAt:-1,_id:1}],
  childLookup:[relation,{referrerMemberId:root},null],
  ancestor:[replay,{acceptanceTag:"TEST_ONLY",scenario:"volume120",table:"v3EconomicEvents","row.ancestorMemberIds":"V3_MEMBER:p","row.type":"ORDER_RECEIVED"}],
  beneficiary:[replay,{acceptanceTag:"TEST_ONLY",scenario:"weekly",table:"v3FormalSettlementCredits","row.beneficiaryMemberId":"V3_MEMBER:p"}],
  selectiveBeneficiary:[replay,{acceptanceTag:"TEST_ONLY",scenario:"indexProbe",table:"indexProbe","row.beneficiaryMemberId":"TEST_ONLY_b_83"}],
  selectiveAncestor:[replay,{acceptanceTag:"TEST_ONLY",scenario:"indexProbe",table:"indexProbe","row.ancestorMemberIds":"TEST_ONLY_a_83"}],
  wallet:[replay,{acceptanceTag:"TEST_ONLY",scenario:"paidTrace",table:"v3FormalWalletEntries","row.memberId":"V3_MEMBER:p"}]
};
function stages(node,output=[]) {
  if(!node||typeof node!=="object")return output;
  if(node.stage)output.push({stage:node.stage,index:node.indexName});
  for(const value of Object.values(node))if(typeof value==="object")stages(value,output);
  return output;
}
const result={};
for(const [label,[table,filter,sort]] of Object.entries(probes)){
  const cmd={explain:{find:table,filter,...(sort&&{sort}),limit:100},verbosity:"executionStats"};
  const query=[{TableName:table,CommandType:"COMMAND",Command:JSON.stringify(cmd)}];
  const raw=execFileSync(process.execPath,[process.env.APPDATA+"/npm/node_modules/@cloudbase/cli/bin/tcb",
   "db","nosql","execute","-e","zhenyan-test-d2grtc0azb3718b06","-c",JSON.stringify(query),"--json"],{encoding:"utf8"});
  const response=JSON.parse(raw.slice(raw.indexOf("{")));
  const report=response.data.results[0][0], stats=report.executionStats;
  result[label]={stages:stages(report.queryPlanner.winningPlan),keys:stats.totalKeysExamined,documents:stats.totalDocsExamined,returned:stats.nReturned};
}
fs.writeFileSync(process.argv[2],JSON.stringify(result,null,2)+"\n");

