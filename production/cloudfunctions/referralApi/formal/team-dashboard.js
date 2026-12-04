const { directory, monthOf, weeklySettlementDate, token, masked, fen, check, levels, hydrate } = require("./team-read");
const { topology, membersPage, pendingCount, pendingPage } = require("./team-query");
const { sourcePage } = require("./team-source-page");
const { finance, sum } = require("./team-finance");

const cache = new Map();
const next = {
  MEMBER: [10000000, "3 位购买合格主套餐的直属会员"],
  DISTRICT: [50000000, "培养 3 个合格区代市场"],
  CITY: [100000000, "培养 2 个合格市代市场"]
};
function paginate(rows, params) {
  const page = Number(params.page || 1);
  check(Number.isSafeInteger(page) && page >= 1);
  const offset = (page - 1) * 15;
  // A refreshed tree can move page boundaries. Tell the client to reload instead of mixing two lists.
  const previous = rows[offset - 1];
  const changed = page > 1 && params.after && params.after !== (previous?.key || previous?.week);
  const list = changed ? [] : rows.slice(offset, offset + 15);
  return { list, page, changed: Boolean(changed), hasMore: offset + 15 < rows.length, total: rows.length };
}
async function readMoney(db, root, formal, week, month) {
  return formal ? finance(db, root, week, month).catch(error => {
      if (error.code === "V3_TEAM_RECONCILIATION_REQUIRED") return null;
      throw error;
    }) : null;
}
async function snapshot(db, user, root, formal, now) {
  const week = weeklySettlementDate(now), month = monthOf(now);
  const [team, money] = await Promise.all([directory(db, root, user, formal, month),readMoney(db,root,formal,week,month)]);
  return assemble(user,root,formal,week,month,team,money);
}
function assemble(user,root,formal,week,month,team,money,sourceRows=money?.rows || []) {
  check(levels.includes(root.identityLevel));
  const totals = new Map();
  for (const r of money?.rows || []) {
    if (!r.sourceMember) continue;
    const t = totals.get(r.sourceMember) || { pendingFen: 0, postedFen: 0 };
    if (r.entryId) t.postedFen = fen(t.postedFen + r.postedFen);
    else t.pendingFen = fen(t.pendingFen + r.accruedFen);
    totals.set(r.sourceMember, t);
  }
  const people = new Map(team.records.map(r => [r.id, r]));
  function publicMember(r) {
    const { id, userId, ...visible } = r;
    const total = totals.get(id);
    return { ...visible, contributionLFen: money?.lifetimeComplete ? money.lifetimeByBuyer.get(id) || 0 : null,
      pendingFen: money && !money.missing.length ? total?.pendingFen || 0 : null,
      postedFen: money ? total?.postedFen || 0 : null };
  }
  const sources = sourceRows.map(r => {
    const person = people.get(r.sourceMember);
    // Short labels are viewer-scoped. Only the viewer’s own settlement and wallet ids may be copied.
    return { type: r.type, key: token(root._id, r.type + "/" + r.sourceId),
      source: r.orderId ? "订单 " + (r.orderNo || r.orderId) : r.type === "PEER" ? "源头 TEAM " + token(root._id, r.sourceTeamId).slice(-12) : "全国双池 " + r.month,
      member: person?.nickname || (r.sourceMember ? masked(r.sourceMember) : ""), memberKey: person?.key || "",
      sourceTeamRunId: r.sourceTeamRunId, sourceBaseFen: r.sourceBaseFen, sourceAt: r.sourceAt, accruedFen: r.accruedFen, postedFen: r.postedFen, posted: Boolean(r.entryId), entryRef: r.entryId ? token(root._id, r.entryId).slice(-12) : "",
      runRef: r.runId ? token(root._id, r.runId).slice(-12) : "", poolAFen: r.poolAFen, poolBFen: r.poolBFen,
      entryId: r.entryId || "", runId: r.runId || "", week: r.week, month: r.month, at: r.at, postedAt: r.postedAt };
  }).sort((a, b) => +b.at - +a.at || a.key.localeCompare(b.key));
  const level = root.identityLevel, promotion = next[level], lifetimeFen = fen(root.lifetimePerformanceFen);
  const threshold = level === "CITY" ? 5000000 : level === "PROVINCE" ? 10000000 : null;
  const overview = { counts: team.counts, week, month, inviteCode: user.inviteCode || "", level, lifetimeFen,
    gapFen: promotion ? Math.max(0, promotion[0] - lifetimeFen) : null, condition: promotion?.[1] || "",
    weekFen: money?.w ?? null, monthFen: money?.m ?? null, threshold, formal, financeUnavailable: formal && !money,
    cards: money?.cards || [], funds: money?.funds || null, incomplete: Boolean(money?.missing.length) };
  return { overview, members: team.records.map(publicMember), sources, history: money?.history || [], markets: money?.markets || [] };
}
function present(data, root, params) {
  const { overview, members, sources, history, markets } = data;
  const member = params.memberKey ? members.find(r => r.key === params.memberKey && !r.pending) : null;
  if (params.memberKey && !member) throw Object.assign(new Error("无权查看该成员"), { code: "FORBIDDEN", isBusinessError: true });
  if (params.view === "history") return { ...paginate(history, params), unavailable: overview.financeUnavailable };
  if (params.view === "sources" || params.view === "member") {
    if (params.view === "member") check(member);
    const rows = sources.filter(r => (!member || r.memberKey === member.key) &&
      (!params.type || r.type === params.type) &&
      (params.range === "week" ? r.week === overview.week : params.range === "month" ? r.month === overview.month : true));
    const result = { ...paginate(rows, params), unavailable: overview.financeUnavailable };
    if (!member || params.view !== "member") return result;
    const mine = markets.filter(r => token(root._id, r.sourceMember) === member.key);
    return { ...result, member, week: overview.week, month: overview.month,
      weekFen: overview.weekFen === null ? null : sum(mine.filter(r => r.week === overview.week), r => r.amountFen),
      monthFen: overview.monthFen === null ? null : sum(mine.filter(r => r.month === overview.month &&
        ["CITY", "PROVINCE"].includes(r.level)), r => r.amountFen) };
  }
  check(!params.view || params.view === "members");
  const query = String(params.search || "").trim().toLowerCase().slice(0, 64);
  const rows = members.filter(r => (params.scope === "pending" ? r.pending : !r.pending) &&
    (params.scope !== "direct" || r.depth === 1) && (params.scope !== "indirect" || r.depth > 1) &&
    (!params.level || r.identityLevel === params.level) &&
    (!query || r.nickname.toLowerCase().includes(query) || r.number.toLowerCase().includes(query)));
  return { ...paginate(rows, params), overview };
}
async function teamDashboard({ db, run, tables, user, root, formal, params, now = new Date() }) {
  const week=weeklySettlementDate(now), month=monthOf(now);
  check(levels.includes(root.identityLevel));
  const key = JSON.stringify([formal, root._id, root.identityLevel, week, month]);
  let item = cache.get(key);
  if (!item || item.until <= +now || params.refresh === true) {
    item = { until: +now + 15000, members:new Map(), value:Promise.all([
      topology(run,root,formal,month,tables),pendingCount(run,root,formal,tables),readMoney(db,root,formal,week,month)]) };
    if (!cache.has(key) && cache.size >= 16) cache.delete(cache.keys().next().value);
    cache.set(key, item);
  }
  try {
    const [tree,pending,money]=await item.value;
    const counts={...tree.summary,pending};
    const format=records=>assemble(user,root,formal,week,month,{records,counts},money,[]);
    if (params.memberKey || ["member","sources","history"].includes(params.view)) {
      let member;
      if (params.memberKey) {
        const known=item.members.get(params.memberKey);
        const at=params.boundTime && new Date(Number(params.boundTime));
        const validKey=typeof params.memberKey==="string" && /^[a-f0-9]{32}$/.test(params.memberKey);
        let id=known;
        if (validKey && !id) {
          const match={...require("./team-query").scope(formal),referrerMemberId:{$in:[...tree.parents.keys()]}};
          if(at && Number.isFinite(+at)) match.boundAt=at;
          if(typeof params.memberSuffix==="string" && params.memberSuffix.length===4)
            match.memberId={$regex:params.memberSuffix.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"$"};
          // Old links contain only the viewer-scoped hash. Read compact keys without joining profiles.
          for(let cursor;;){
            const keys=await run((tables||require("./team-query").names).edges,[{$match:{...match,...(cursor&&{_id:{$gt:cursor}})}},
              {$sort:{_id:1}},{$limit:100},{$project:{_id:1,memberId:1}}]);
            id=keys.find(r=>token(root._id,r.memberId)===params.memberKey)?.memberId;
            if(id || keys.length<100) break;
            cursor=keys[keys.length-1]._id;
          }
        }
        if(id) {
          const part=await membersPage(run,tree,root,formal,{},tables,{memberId:id});
          member=part.list.find(r=>r.key===params.memberKey);
        }
        if (!member) throw Object.assign(new Error("无权查看该成员"),{code:"FORBIDDEN",isBusinessError:true});
      }
      if (params.view==="history") return present(format([]),root,params);
      if (params.view==="member") check(member);
      const {selected,...page}=await sourcePage(run,root,money,params,member,week,month);
      const ids=[...new Set(selected.map(r=>r.sourceMember).filter(Boolean))];
      const people=member?[member]:ids.length?(await membersPage(run,tree,root,formal,{},tables,{memberId:{$in:ids}})).list:[];
      const data=assemble(user,root,formal,week,month,{records:people,counts},money,selected);
      const byKey=new Map(data.sources.map(r=>[r.key,r]));
      const details=present(data,root,{...params,page:1,after:""});
      return {...details,...page,list:selected.map(r=>byKey.get(token(root._id,r.type+"/"+r.sourceId)))};
    }
    check(!params.view || params.view==="members");
    if (params.scope==="pending") {
      const page=await pendingPage(run,root,formal,params,pending,tables);
      const found=page.list.map(r=>({...r,pending:true,depth:0,inviter:user.nickname||"微信用户"}));
      await hydrate(db,found,root,formal);
      const data=format(found);
      return {...page,list:data.members,overview:data.overview};
    }
    const page=await membersPage(run,tree,root,formal,params,tables);
    for (const r of page.list) {
      if (item.members.size>=75) item.members.delete(item.members.keys().next().value);
      item.members.set(r.key,r.id);
    }
    const data=format(page.list);
    return {...page,list:data.members,overview:data.overview};
  }
  catch (error) { if (cache.get(key) === item) cache.delete(key); throw error; }
}
module.exports = { teamDashboard, snapshot, present };
