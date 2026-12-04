// Package only as the TEST acceptance function, never with referralApi.
const cloud = require("wx-server-sdk");
const rawCloud = require("@cloudbase/node-sdk");
const { isTestRuntime, TEST_ENV_ID } = require("./_shared/test-runtime");
const { snapshot, present,teamDashboard } = require("./team-dashboard");
const {finance}=require("./team-finance");
const {sourcePage}=require("./team-source-page");
const {monthOf,weeklySettlementDate,token}=require("./team-read");
cloud.init({ env: TEST_ENV_ID });
const native = cloud.database();
const raw = rawCloud.init({ env: TEST_ENV_ID }).database();
const scaleTables = { users: "teamV2TestOnlyUsers", v3ReferralRelations: "teamV2TestOnlyRelations",
  v3EconomicMembers: "teamV2TestOnlyMembers",v3ReferralCandidates:"teamV2TestOnlyCandidates" };
const scenarios = {
  pending: ["p", "2026-10-27T13:00:00Z"], weekly: ["p", "2026-10-28T00:00:00Z"],
  peerPending: ["a", "2026-10-28T00:00:00Z"], peerPosted: ["a", "2026-10-31T16:00:00Z"],
  national: ["p", "2026-10-31T16:00:00Z"], failedTrace: ["p", "2026-10-31T16:00:00Z"],
  paidTrace: ["p", "2026-10-31T16:00:00Z"], missingTrace: ["p", "2026-10-31T16:00:00Z"],
  volume120:["p","2026-10-27T13:00:00Z"]
};
// Filters are set by the unchanged reader. Only this adapter knows physical TEST collection names.
function isolatedDb(scenario, scale, metrics) {
  return { command: native.command, collection(table) {
    const physical = scale && scaleTables[table];
    const path = k => physical ? k : "row." + k;
    return { where(filter) {
      const where = physical ? { acceptanceTag: "TEST_ONLY" } : { acceptanceTag: "TEST_ONLY", scenario, table };
      for (const [k, v] of Object.entries(filter)) where[path(k)] = v;
      let query = native.collection(physical || "teamV2TestOnlyReplay").where(where);
      const chain = { field(fields) {
        query = query.field(Object.fromEntries(Object.entries(fields).map(([k,v]) => [path(k),v]))); return chain;
      }, orderBy(k,d) { query = query.orderBy(path(k), d); return chain; },
      limit(n) { query = query.limit(n); return chain; }, async get() {
        metrics.queries++; const result = await query.get(); metrics.rows += result.data.length;
        return { data: physical ? result.data : result.data.map(d => d.row) };
      } }; return chain;
    } };
  } };
}
exports.main = async function(event, context) {
  if (!isTestRuntime(process.env, context) || process.env.SCF_NAMESPACE !== TEST_ENV_ID) throw Error("TEST_ONLY");
  const metrics = { queries: 0, rows: 0 }, start = Date.now();
  if (event.mode === "finance" && Object.hasOwn(scenarios, event.scenario)) {
    const [userId, at] = scenarios[event.scenario];
    const db = isolatedDb(event.scenario, false, metrics);
    const fetch = async (table, id) => (await db.collection(table).where({ _id: id }).limit(1).get()).data[0];
    const [user, root] = await Promise.all([fetch("users", userId), fetch("v3EconomicMembers", "V3_MEMBER:" + userId)]);
    if(event.dashboard){
      const select=table=>({acceptanceTag:"TEST_ONLY",scenario:event.scenario,table});
      const run=async(table,pipeline)=>{
        const stages=[{$match:select(table)},{$replaceRoot:{newRoot:"$row"}}];
        for(const stage of pipeline) {
          if(!stage.$lookup){stages.push(stage);continue;}
          const {from,localField,foreignField,as}=stage.$lookup;
          stages.push({$lookup:{from:"teamV2TestOnlyReplay",let:{joined:"$"+localField},as,pipeline:[
            {$match:{...select(from),$expr:{$eq:["$row."+foreignField,"$$joined"]}}},{$replaceRoot:{newRoot:"$row"}}]}});
        }
        metrics.queries++;
        const result=await raw.collection("teamV2TestOnlyReplay").options({raw:true}).aggregate(stages).end();
        metrics.rows+=result.data.length;return result.data;
      };
      const dash=params=>teamDashboard({db,run,user,root,formal:true,params,now:new Date(at)});
      const front=await dash({refresh:true}),firstMs=Date.now()-start;
      const sources=await dash({view:"sources"});
      const member=front.list.length?await dash({view:"member",memberKey:front.list[0].key,boundTime:front.list[0].boundTime}):null;
      const pending=await dash({scope:"pending"});
      return {tag:"TEST_ONLY",funds:front.overview.funds,unavailable:front.overview.financeUnavailable,cards:front.overview.cards,
        counts:front.overview.counts,pending:pending.total,detailMatched:member?member.member.key===front.list[0].key:null,
        sources:sources.list,sourceCount:sources.total,firstMs,metrics,elapsedMs:Date.now()-start};
    }
    if (event.pages) {
      const week=weeklySettlementDate(new Date(at)),month=monthOf(new Date(at));
      const money=await finance(db,root,week,month);
      const auditMs=Date.now()-start;
      const run=async(table,pipeline)=>{
        const [match,sort,skip,limit,project]=pipeline;
        const phys=obj=>Object.fromEntries(Object.entries(obj).map(([k,v])=>["row."+k,v]));
        metrics.queries++;
        const result=await raw.collection("teamV2TestOnlyReplay").options({raw:true}).aggregate([
          {$match:{acceptanceTag:"TEST_ONLY",scenario:event.scenario,table,...phys(match.$match)}},
          {$sort:phys(sort.$sort)},skip,limit,{$project:{_id:"$row._id",at:"$row."+project.$project.at.slice(1)}}]).end();
        metrics.rows+=result.data.length;return result.data;
      };
      const seen=new Set(); let after="",total=0,accrued=0,posted=0,firstMs,secondMs;
      for(let page=1;;page++){
        const t=Date.now(),p=await sourcePage(run,root,money,{page,after},null,week,month);
        if(page===1)firstMs=Date.now()-t;
        if(page===2)secondMs=Date.now()-t;
        if(p.changed)throw Error("page moved");
        for(const r of p.selected){
          after=token(root._id,r.type+"/"+r.sourceId);
          if(seen.has(after))throw Error("duplicate");
          seen.add(after);accrued+=r.accruedFen;posted+=r.postedFen;
        }
        total=p.total;if(!p.hasMore)break;
      }
      return {tag:"TEST_ONLY",total,unique:seen.size,accrued,posted,funds:money.funds,auditMs,firstMs,secondMs,metrics,elapsedMs:Date.now()-start};
    }
    const data = await snapshot(db, user, root, true, new Date(at));
    return { tag: "TEST_ONLY", scenario: event.scenario, funds: data.overview.funds, unavailable: data.overview.financeUnavailable,
      cards: data.overview.cards, sources: data.sources, metrics, elapsedMs: Date.now()-start };
  }
  if (![118,1000,5000].includes(event.size)) throw Error("invalid size");
  const userId = "TEST_ONLY_" + event.size + "_00000", root = { _id: "V3_MEMBER:" + userId, userId, identityLevel: "MEMBER", lifetimePerformanceFen: 0 };
  if (event.mode === "after") {
    const tables={members:scaleTables.v3EconomicMembers,edges:scaleTables.v3ReferralRelations,profiles:scaleTables.users,candidates:scaleTables.v3ReferralCandidates};
    const run=async(table,pipeline)=>{
      if (!Object.values(tables).includes(table)) throw Error("TEST_ONLY");
      metrics.queries++;
      const {data}=await raw.collection(table).options({raw:true}).aggregate(pipeline).end();
      metrics.rows+=data.length;
      return data;
    };
    const db=isolatedDb("scale",true,metrics);
    const dash=params=>teamDashboard({db,run,tables,user:{_id:userId},root,formal:false,params,now:new Date("2026-11-27T10:00:00Z")});
    const first=await dash({refresh:true});
    const firstMs=Date.now()-start;
    const second=await dash({page:2,after:first.list.at(-1).key});
    const nextPageMs=Date.now()-start-firstMs,firstTwoQueries=metrics.queries;
    const detail=await dash({view:"member",memberKey:first.list[0].key,boundTime:first.list[0].boundTime});
    const filtered=await dash({scope:"indirect",level:"MEMBER",search:"00011"});
    return {summary:first.overview.counts,count:first.total,firstRows:first.list.length,secondRows:second.list.length,
      overlap:second.list.filter(r=>first.list.some(f=>f.key===r.key)).length,changed:second.changed,firstMs,
      nextPageMs,firstTwoQueries,detailMatched:detail.member?.key===first.list[0].key,filtered:filtered.total,metrics,elapsedMs:Date.now()-start};
  }
  if (event.mode !== "before") throw Error("invalid benchmark");
  const db = isolatedDb("scale",true,metrics), now = new Date("2026-11-27T10:00:00Z");
  const data = await snapshot(db,{ _id:userId },root,false,now);
  const page = present(data,root,{page:event.page===2?2:1});
  return {count:page.total, rows:page.list.length, metrics,elapsedMs:Date.now()-start};
};
