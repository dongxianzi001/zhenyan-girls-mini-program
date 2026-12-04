// The member table and the binding edge must agree before a branch can grant access.
const { check, levels, token, masked } = require("./team-read");
const names = { members:"v3EconomicMembers", edges:"v3ReferralRelations", profiles:"users", candidates:"v3ReferralCandidates", orders:"orders" };
const pageSize = 15;
function scope(formal) {
  return formal ? { domain:"V3", fundDomain:"FORMAL", isTestData:false } :
    { domain:"V3", fundDomain:{ $ne:"FORMAL" }, isTestData:{ $ne:false } };
}
function join(from, localField, foreignField, as) { return { $lookup:{from,localField,foreignField,as} }; }
function pageNumber(value) {
  const page = Number(value || 1);
  check(Number.isSafeInteger(page) && page >= 1 && Number.isSafeInteger(page * pageSize));
  return page;
}
async function allGroups(run, table, pipeline) {
  const result = [];
  for (let skip = 0;; skip += 100) {
    const rows = await run(table,[...pipeline,{$sort:{_id:1}},{$skip:skip},{$limit:100}]);
    result.push(...rows);
    if (rows.length < 100) return result;
  }
}
function memberJoin(tables) {
  return [join(tables.members,"memberId","_id","node"), {$addFields:{m:{$arrayElemAt:["$node",0]}}}];
}
function validEdge(formal) {
  const constraints = formal ? [{$eq:["$m.fundDomain","FORMAL"]},{$eq:["$m.isTestData",false]}] :
    [{$ne:[{$ifNull:["$m.fundDomain",""]},"FORMAL"]},{$ne:[{$ifNull:["$m.isTestData",true]},false]}];
  return {$and:[...constraints,{$eq:["$_id",{$concat:["V3_RELATION:","$memberId"]}]},
    {$eq:["$m._id",{$concat:["V3_MEMBER:","$m.userId"]}]},{$eq:["$m.referrerMemberId","$referrerMemberId"]},
    {$eq:["$m.domain","V3"]},{$in:["$m.identityLevel",levels]},{$eq:[{$type:"$boundAt"},"date"]}]};
}
async function topology(run, root, formal, month, tables = names) {
  const parents = new Map([[root._id,0]]), counts = new Map();
  const from = new Date(month+"-01T00:00:00+08:00"), to = new Date(Date.UTC(+month.slice(0,4),+month.slice(5),1)-28800000);
  let frontier = [root._id], total = 0, newMembers = 0, depth = 0;
  while (frontier.length) {
    check(++depth <= 101);
    const next = [];
    for (let i = 0; i < frontier.length; i+=100) {
      const groups = await allGroups(run,tables.edges,[
        {$match:{...scope(formal),referrerMemberId:{$in:frontier.slice(i,i+100)}}},
        ...memberJoin(tables),join(tables.edges,"memberId","referrerMemberId","children"),
        {$group:{_id:{parent:"$referrerMemberId", branch:{$cond:[{$gt:[{$size:"$children"},0]},"$memberId",null]}},
          count:{$sum:1},invalid:{$sum:{$cond:[validEdge(formal),0,1]}},
          added:{$sum:{$cond:[{$and:[{$gte:["$boundAt",from]},{$lt:["$boundAt",to]}]},1,0]}}}}
      ]);
      for (const g of groups) {
        check(!g.invalid && parents.has(g._id.parent));
        if (g._id.branch) {
          check(!parents.has(g._id.branch) && g.count===1);
          parents.set(g._id.branch,depth); next.push(g._id.branch);
        }
        total+=g.count; newMembers+=g.added;
        counts.set(g._id.parent,(counts.get(g._id.parent)||0)+g.count);
      }
    }
    frontier=next;
  }
  const direct = counts.get(root._id)||0;
  return { parents,counts,summary:{total,direct,indirect:total-direct,newMembers} };
}
function searchPattern(input) {
  return String(input||"").trim().slice(0,64).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
}
function applySearch(base,phrase) {
  if (phrase) base.push({$addFields:{searchName:{$ifNull:["$p.nickname","微信用户"]},
    searchNumber:{$concat:["••••",{$substrCP:["$m.userId",{$max:[0,{$subtract:[{$strLenCP:"$m.userId"},4]}]},4]}]}}},
    {$match:{$or:[{searchName:{$regex:phrase,$options:"i"}},{searchNumber:{$regex:phrase,$options:"i"}}]}});
}
async function membersPage(run, tree, root, formal, params, tables=names, target={}) {
  const page=pageNumber(params.page), offset=(page-1)*pageSize, scoped=params.scope||"all";
  const parents=[...tree.parents.keys()].filter(id=>scoped==="direct"?id===root._id:scoped==="indirect"?id!==root._id:true);
  if (!parents.length) return {list:[],page,total:0,hasMore:false,changed:Boolean(params.after)};
  const base=[{$match:{...scope(formal),referrerMemberId:{$in:parents},...target}}];
  const phrase=searchPattern(params.search);
  const hydrate=[...memberJoin(tables),join(tables.profiles,"m.userId","_id","profiles"),{$addFields:{p:{$arrayElemAt:["$profiles",0]}}}];
  const filterFirst=Boolean(params.level||phrase);
  if (filterFirst) {
    base.push(...hydrate);
    if (params.level) base.push({$match:{"m.identityLevel":params.level}});
    applySearch(base,phrase);
  }
  const totalPromise=filterFirst || Object.keys(target).length ? run(tables.edges,[...base,{$count:"n"}]).then(r=>r[0]?.n||0) :
    Promise.resolve(scoped==="direct"?tree.summary.direct:scoped==="indirect"?tree.summary.indirect:tree.summary.total);
  const takePrevious=offset>0&&Boolean(params.after);
  const recordsPromise=run(tables.edges,[...base,{$sort:{boundAt:-1,_id:1}},{$skip:Math.max(0,offset-(takePrevious?1:0))},
    {$limit:pageSize+(takePrevious?1:0)},...(filterFirst?[]:hydrate),{$project:{memberId:1,referrerMemberId:1,boundAt:1,
      valid:validEdge(formal),userId:"$m.userId",identityLevel:"$m.identityLevel",profileId:"$p._id",nickname:"$p.nickname",
      avatarUrl:"$p.avatarUrl",status:"$p.status",test:"$p.isTestData",fund:"$p.fundDomain"}}]);
  const [records,total]=await Promise.all([recordsPromise,totalPromise]);
  const list=records.map(r=>{
    check(r.valid && r.profileId===r.userId && tree.parents.has(r.referrerMemberId) &&
      !(formal&&(r.test===true||r.fund==="TEST_SIMULATION")));
    return {id:r.memberId,key:token(root._id,r.memberId),number:masked(r.userId),nickname:r.nickname||"微信用户",avatarUrl:r.avatarUrl||"",
      identityLevel:r.identityLevel,boundAt:r.boundAt,boundTime:+r.boundAt,depth:tree.parents.get(r.referrerMemberId)+1,
      inactive:r.status!=="active",directCount:tree.counts.get(r.memberId)||0};
  });
  const changed=takePrevious && list.shift()?.key!==params.after;
  return {list:changed?[]:list,total,page,changed:Boolean(changed),hasMore:offset+pageSize<total};
}
function candidates(root,formal,tables) {
  return [
    {$match:{...scope(formal),referrerMemberId:root._id}},...memberJoin(tables),
    {$match:{"m.domain":"V3","m.referrerMemberId":{$in:[null,""]},memberId:{$ne:root._id},
      ...(formal?{"m.isTestData":false,"m.fundDomain":"FORMAL"}:{"m.isTestData":{$ne:false},"m.fundDomain":{$ne:"FORMAL"}})}},
    {$match:{$expr:{$and:[{$eq:["$_id",{$concat:["V3_CANDIDATE:","$memberId"]}]},
      {$eq:["$memberId",{$concat:["V3_MEMBER:","$m.userId"]}]}]}}}];
}
async function pendingCount(run,root,formal,tables=names) {
  const rows=await run(tables.candidates,[...candidates(root,formal,tables),{$count:"n"}]);
  return rows[0]?.n||0;
}
async function pendingPage(run,root,formal,params,totalPending,tables=names) {
  const page=pageNumber(params.page),offset=(page-1)*pageSize,prior=Boolean(offset&&params.after);
  const base=candidates(root,formal,tables);
  const phrase=searchPattern(params.search);
  if(params.level) base.push({$match:{"m.identityLevel":params.level}});
  if(phrase) {
    base.push(join(tables.profiles,"m.userId","_id","profiles"),{$addFields:{p:{$arrayElemAt:["$profiles",0]}}});
    applySearch(base,phrase);
  }
  const [total,rows]=await Promise.all([params.level||phrase?
    run(tables.candidates,[...base,{$count:"n"}]).then(r=>r[0]?.n||0):totalPending,
    run(tables.candidates,[...base,{$addFields:{verifiedAt:{$ifNull:["$updatedAt","$createdAt"]}}},
      {$sort:{verifiedAt:-1,_id:1}},{$skip:Math.max(0,offset-(prior?1:0))},{$limit:pageSize+(prior?1:0)},
      {$project:{_id:0,id:"$memberId",userId:"$m.userId",identityLevel:"$m.identityLevel",verifiedAt:1}}])]);
  const changed=prior && (!rows.length||token(root._id,rows.shift().id)!==params.after);
  return {total,page,hasMore:offset+pageSize<total,changed:Boolean(changed),list:changed?[]:rows};
}
module.exports={topology,membersPage,names,scope,pageNumber,pendingCount,pendingPage};

