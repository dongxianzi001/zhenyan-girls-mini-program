const assert = require("node:assert/strict");
const display = require("../../miniprogram/utils/team-display");
const { fixture, addManualGrade } = require("../v3-formal-settlement-link/team-source");
const { database } = require("../v3-weekly-source-scan/run");
const { offlineDb } = require("../v3-finance-delivery/offline-db");
const { recordFormalTeamSource } = require("../../cloudfunctions/shared/v3-formal-team-source");
const { runFormalDirectWeek } = require("../../cloudfunctions/shared/v3-formal-direct-coordinator");
const { postFormalTeamSource } = require("../../cloudfunctions/shared/v3-formal-team-post");
const { accrueFormalPeer } = require("../../cloudfunctions/shared/v3-formal-peer-accrual");
const { monthlyWalletSettlement } = require("../../cloudfunctions/shared/v3-formal-monthly-wallet");
const Module = require("node:module");
const { snapshot, present } = require("../../cloudfunctions/referralApi/team-dashboard");
const { monthOf, weeklySettlementDate } = require("../../cloudfunctions/referralApi/team-read");
const F = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const id = user => "V3_MEMBER:" + user;

// The finance fake supports scalar fields. Emulate CloudBase scalar membership
// on the frozen ancestor array; expose no write or transaction methods to the reader.
function readDb(state) {
  const db = offlineDb(state);
  return { command: db.command, collection(name) {
    const q = db.collection(name);
    return { where(condition) {
      if (condition.ancestorMemberIds) {
        const value = condition.ancestorMemberIds;
        condition = { ...condition, ancestorMemberIds: { test: ids => ids.includes(value) } };
      }
      return q.where(condition);
    } };
  } };
}
function setup(state, user, now) {
  const root = state.v3EconomicMembers.find(r => r.userId === user);
  return snapshot(readDb(state), state.users.find(r => r._id === user), root, true, now);
}
function edge(state, user, parent, at) {
  state.v3EconomicMembers.find(r => r.userId === user).referrerMemberId = id(parent);
  state.v3ReferralRelations.push({ ...F, _id: "V3_RELATION:" + id(user), memberId: id(user),
    referrerMemberId: id(parent), boundAt: at });
}
async function checkMemberDetail(response) {
  const referral = require("../../miniprogram/services/referral");
  const originalRead = referral.getMyTeamDashboard;
  const originalApp = global.getApp, originalPage = global.Page;
  const path = require.resolve("../../miniprogram/pages/v3-team-member-detail/index");
  const originalModule = require.cache[path];
  let definition;
  try {
    global.Page = value => { definition = value; };
    delete require.cache[path];
    require(path);
    referral.getMyTeamDashboard = async () => response;
    for (const environmentName of ["test", "production"]) {
      global.getApp = () => ({ globalData: { cloudEnvironment: { valid: true, environmentName } } });
      const page = { ...definition, data: { ...definition.data, view: "member" },
        setData(value) { Object.assign(this.data, value); } };
      await page.loadDetail();
      assert.equal(page.data.error, "");
      assert.equal(page.data.ledgerOffline, environmentName === "test");
      assert.equal(page.data.member.posted, environmentName === "test" ? "未接入" : "¥112.50");
      assert.equal(page.data.weekAmount, environmentName === "test" ? "" : "¥450.00");
      assert.equal(page.data.monthAmount, environmentName === "test" ? "" : "¥0.00");
    }
  } finally {
    referral.getMyTeamDashboard = originalRead;
    if (originalApp) global.getApp = originalApp; else delete global.getApp;
    if (originalPage) global.Page = originalPage; else delete global.Page;
    delete require.cache[path];
    if (originalModule) require.cache[path] = originalModule;
  }
}
async function main(record = () => {}) {
  // All handlers below receive in-memory databases. No wx-server-sdk, credentials or cloud access.
  Object.assign(process.env, { TCB_ENV: "cloud1-d0gg4j781065160fc", SCF_NAMESPACE: "cloud1-d0gg4j781065160fc",
    V3_FORMAL_ORDER_RELEASE: "enabled", V3_FORMAL_DIRECT_WEEK_RELEASE: "enabled",
    V3_FORMAL_TEAM_WEEK_RELEASE: "enabled", V3_FORMAL_PEER_ACCRUAL_RELEASE: "enabled" });
  const state = fixture(), event = state.v3EconomicEvents[0], at = event.receivedAt;
  const postedAt = new Date("2026-10-28T00:00:00Z");
  addManualGrade(state, "a", "CITY");
  edge(state, "p", "a", new Date("2026-10-10T00:00:00Z"));
  event.ancestorMemberIds.push(id("a"));
  state.v3EconomicMembers.find(m => m.userId === "p").identityLevel = "CITY";
  state.v3EconomicMembers.find(m => m.userId === "a").identityLevel = "CITY";
  for (const userId of ["candidate", "other"]) state.v3EconomicMembers.push({ ...F, _id: id(userId), userId, identityLevel: "MEMBER" });
  for (const m of state.v3EconomicMembers) m.lifetimePerformanceFen = ["p", "a"].includes(m.userId) ? 45000 : 0;
  state.v3LifetimeContributions = event.ancestorMemberIds.map(memberId => ({ ...F, _id: "V3_L:" + event._id + ":" + memberId,
    memberId, eventId: event._id, amountFen: event.amountFen }));
  state.users = state.v3EconomicMembers.map(m => ({ _id: m.userId, nickname: "会员" + m.userId, status: "active" }));
  state.v3ReferralCandidates = [{ ...F, _id: "V3_CANDIDATE:" + id("candidate"), referrerMemberId: id("a"),
    memberId: id("candidate"), updatedAt: at }];
  state.v3FormalPeerAccruals = [];
  const db = database(state), args = { db, eventId: event._id, runtimeContext: { namespace: process.env.TCB_ENV }, now: postedAt };
  await recordFormalTeamSource(args);
  const empty = await setup(state, "other", at);
  assert.deepEqual(empty.overview.counts, { total: 0, direct: 0, indirect: 0, newMembers: 0, pending: 0 });
  assert.equal(empty.overview.weekFen, null);
  const ordinary = display.dashboard(empty.overview);
  assert.equal(ordinary.w, "不适用");
  assert.equal(ordinary.m, "不适用");
  assert.equal(ordinary.cardsView.find(c => c.type === "TEAM").accrued, "不适用");
  assert.equal(ordinary.fundsView.find(r => r.label === "可提现余额").value, "¥0.00");
  // Invoke the real cloud entry with an isolated SDK transport and a different claimed viewer.
  let openid = "wx-b";
  for (const u of state.users) u.openid = "wx-" + u._id;
  const cloud = { init() {}, getWXContext: () => ({ OPENID: openid }), database: () => readDb(state) };
  const original = Module.prototype.require;
  let api;
  try {
    // This identity fixture is an empty-team viewer. Aggregation itself is measured against TEST NoSQL.
    const raw = {init:()=>({database:()=>({collection:()=>({options:()=>({aggregate:()=>({end:async()=>({data:[]})})})})})})};
    Module.prototype.require = function(name) { return name === "wx-server-sdk" ? cloud : name === "@cloudbase/node-sdk" ? raw : original.apply(this, arguments); };
    api = require("../../cloudfunctions/referralApi/index");
    const deniedClaim = await api.main({action:"getMyTeamDashboard",memberId:id("a"),openid:"wx-a"},args.runtimeContext);
    assert.equal(deniedClaim.success,true);
    assert.equal(deniedClaim.data.overview.counts.total,0);
  } finally { Module.prototype.require = original; }
  const request = { action: "getMyTeamDashboard", memberId: id("a"), userId: "a", openid: "wx-a" };
  openid = "";
  assert.equal((await api.main(request, args.runtimeContext)).code, "WECHAT_IDENTITY_NOT_AVAILABLE");
  const self = await setup(state, "b", at);
  assert.equal(self.sources.length, 0);
  const before = await setup(state, "p", at), a = await setup(state, "a", at);
  const testDisplay = display.dashboard({ ...before.overview, formal: false });
  const testMember = display.dashboard({ ...empty.overview, formal: false, lifetimeFen: 90000 });
  assert.equal(testMember.l, "¥900.00");
  assert.equal(testMember.identity, ordinary.identity);
  assert.deepEqual(testDisplay.cardsView, []);
  assert.deepEqual(testDisplay.fundsView, []);
  assert.equal(testDisplay.w, "未接入");
  assert.equal(testDisplay.m, "未接入");
  assert.equal(display.member(before.members[0], true).posted, "未接入");
  assert.equal(display.money(undefined), "暂无数据");
  assert.equal(display.member({ ...before.members[0], postedFen: null }).posted, "待核对");
  const pool = overview => display.dashboard(overview).cardsView.find(c => c.type === "NATIONAL");
  assert.equal(pool(before.overview).poolA, "尚未达标");
  assert.equal(pool({ ...before.overview, monthFen: before.overview.threshold }).poolA, "待月结");
  assert.equal(pool({ ...before.overview, monthFen: null }).poolB, "待核对");
  record("pending", state, "p", at);
  const mixed = structuredClone(state);
  mixed.v3FormalWallets.push({ ...F, isTestData: true, memberId: id("p"), availableBalanceFen: 999999 });
  mixed.v3ReferralRelations.push({ ...mixed.v3ReferralRelations[0], _id: "legacy-edge", domain: "V2" });
  assert.equal((await setup(mixed, "p", at)).overview.funds.availableFen, 0);
  const partial = structuredClone(state); partial.v3FormalTeamSources = [];
  assert.equal((await setup(partial, "p", at)).overview.weekFen, null);
  const unpaid = structuredClone(state); unpaid.v3FormalPaymentEvidence = [];
  assert.equal((await setup(unpaid, "p", at)).overview.financeUnavailable, true);
  assert.equal(before.members[0].contributionLFen, 45000);
  assert.equal(a.members.find(m => m.nickname === "会员b").contributionLFen, 45000);
  assert.equal(before.members[0].pendingFen, 11250); assert.equal(before.members[0].postedFen, 0);
  assert.deepEqual(before.overview.counts, { total: 1, direct: 1, indirect: 0, newMembers: 1, pending: 0 });
  assert.deepEqual(a.overview.counts, { total: 2, direct: 1, indirect: 1, newMembers: 2, pending: 1 });
  assert.equal(before.overview.weekFen, 45000); assert.equal(a.overview.weekFen, 0);
  assert.equal(before.overview.monthFen, 45000); assert.equal(a.overview.monthFen, 0);
  const parent = state.v3EconomicMembers.find(m => m.userId === "a");
  assert.equal(present(a, parent, { scope: "pending" }).list[0].received, false);
  assert.equal(present(a, parent, { scope: "indirect", search: "会员b", level: "MEMBER" }).total, 1);
  assert.throws(() => present(empty, parent, { view: "member", memberKey: a.members[0].key }), /无权/);
  // More than one database and display page. An already-bound candidate is excluded.
  const paged = structuredClone(state);
  for (let i = 0; i < 115; i++) {
    const userId = "extra" + String(i).padStart(3, "0");
    paged.v3EconomicMembers.push({ ...F, _id: id(userId), userId, identityLevel: "MEMBER" });
    paged.users.push({ _id: userId, nickname: userId, status: "active" }); edge(paged, userId, "a", at);
  }
  edge(paged, "candidate", "a", at);
  const expanded = await setup(paged, "a", at);
  assert.equal(expanded.overview.counts.total, 118); assert.equal(expanded.overview.counts.pending, 0);
  const pages = [];
  for (let page = 1; page <= 8; page++) pages.push(...present(expanded, parent, { page }).list.map(r => r.key));
  assert.equal(new Set(pages).size, 118);
  assert.equal(present(expanded, parent, { page: 2, after: "stale-boundary" }).changed, true);
  const beforeMonth = await setup(state, "p", new Date("2026-10-31T16:00:00Z"));
  assert.equal(beforeMonth.overview.monthFen, 0);
  await runFormalDirectWeek(args); await runFormalDirectWeek(args); await postFormalTeamSource(args);
  await postFormalTeamSource(args);
  const after = await setup(state, "p", postedAt);
  record("weekly", state, "p", postedAt);
  assert.equal(after.overview.funds.postedFen, 11250); assert.equal(after.overview.funds.pendingFen, 0);
  assert.equal(after.members[0].postedFen, 11250); assert.equal(after.history[0].fen, 45000);
  assert.equal(display.member(after.members[0]).posted, "¥112.50");
  await checkMemberDetail({ list: [], member: after.members[0], hasMore: false, weekFen: 45000, monthFen: 0 });
  assert.equal(after.sources.length, 2); assert(after.sources.every(r => r.entryRef && r.runRef));
  const team = state.v3FormalSettlementCredits.find(r => r.type === "TEAM");
  await accrueFormalPeer({ ...args, teamId: team._id });
  const peer = await setup(state, "a", postedAt);
  record("peerPending", state, "a", postedAt);
  assert.equal(peer.sources[0].accruedFen, 1125); assert.equal(peer.sources[0].postedFen, 0);
  assert.equal(peer.members.find(m => m.nickname === "会员p").pendingFen, 1125);
  const end = new Date("2026-10-31T16:00:00Z");
  process.env.V3_FORMAL_MONTHLY_WALLET_RELEASE = "enabled";
  process.env.V3_FORMAL_NATIONAL_PREVIEW = "enabled";
  async function closeMonth(sample, kind) {
    sample.v3ReceiptMonths = [{ ...F, _id: "V3_RECEIPT_MONTH:2026-10", month: "2026-10", status: "CLOSED", closedAt: end, revision: 1 }];
    const local = database(sample);
    local.serverDate = () => end;
    const input = { db: local, kind, month: "2026-10", now: end, operator: "isolated", runtimeContext: args.runtimeContext };
    const preview = await monthlyWalletSettlement(input);
    const confirmed = { ...input, expectedDigest: preview.digest, post: true };
    assert.equal((await monthlyWalletSettlement(confirmed)).status, "COMPLETE");
    assert.equal((await monthlyWalletSettlement(confirmed)).postedFen, preview.totalFen);
  }
  await closeMonth(state, "PEER");
  const monthly = await setup(state, "a", end);
  record("peerPosted", state, "a", end);
  assert.equal(monthly.overview.funds.postedFen, 1125);
  assert.equal(monthly.members.find(m => m.nickname === "会员p").postedFen, 1125);
  // Independent eligible order: 120 sets at 450 yuan, M=54,000 for the only city agent.
  const national = fixture();
  const order = national.orders[0], receipt = national.v3EconomicEvents[0];
  const amountFen = 120 * 45000;
  order.items[0].quantity = 120; order.items[0].subtotalFen = amountFen;
  order.goodsAmountFen = order.payAmountFen = receipt.amountFen = national.v3FormalPaymentEvidence[0].amountFen = amountFen;
  national.v3EconomicMembers[1].identityLevel = "CITY";
  national.v3EconomicMembers.forEach(m => { m.lifetimePerformanceFen = 0; });
  national.users = state.users;
  await recordFormalTeamSource({ ...args, db: database(national) });
  national.v3EconomicTasks.push({ ...F, _id: "V3_TASK:MARKET_FORMAL:" + receipt._id, eventId: receipt._id, kind: "MARKET_FORMAL", status: "DONE" });
  await closeMonth(national, "NATIONAL");
  const nationalView = await setup(national, "p", end);
  record("national", national, "p", end);
  const allocation = nationalView.sources.filter(r => r.type === "NATIONAL");
  assert.equal(allocation.length, 1);
  assert.deepEqual([allocation[0].poolAFen, allocation[0].poolBFen, allocation[0].postedFen], [54000, 54000, 108000]);
  assert.equal(nationalView.overview.funds.postedFen, 108000);
  assert.equal(nationalView.overview.cards.find(c => c.type === "NATIONAL").postedFen, 108000);
  const {createFormalWithdrawRequest,advanceFormalWithdraw}=require("../../cloudfunctions/shared/withdraw-service");
  Object.assign(state,{systemSettings:[{...F,_id:"V3_FORMAL_WITHDRAW_RULES",enabled:true}],
    v3FormalWithdrawRequests:[],v3FormalWithdrawAudit:[],v3FormalWithdrawPaymentRefs:[]});
  const {requestId}=await createFormalWithdrawRequest({db,userId:"p",amountFen:10000,clientRequestId:"TEST_ONLY_100",
    accountInfo:{payeeName:"隔离验收",bankName:"测试银行",bankCardNo:"000000000000",phone:"10000000000"}});
  const advance=(status,details={})=>advanceFormalWithdraw({db,withdrawId:requestId,status,operator:"TEST_ONLY",...details});
  for(const status of ["UNDER_REVIEW","APPROVED","PAYING"]) await advance(status);
  await advance("PAYMENT_FAILED",{remark:"TEST_ONLY 未确定扣款"});
  const frozen = await setup(state, "p", end);
  record("failedTrace", state, "p", end);
  assert.equal(frozen.overview.funds.frozenFen, 10000); assert.equal(frozen.overview.funds.bankPaidFen, 0);
  await advance("PAID",{paymentInfo:{paymentMethod:"银行卡",externalPaymentReference:"TEST_ONLY_BANK_100",
    externalPaidAt:"2026-10-28T00:01:00Z",externalPaidAmountFen:10000,evidenceRef:"TEST_ONLY_PROOF_100"}});
  const paid = await setup(state, "p", end);
  record("paidTrace", state, "p", end);
  assert.equal(paid.overview.funds.bankPaidFen, 10000); assert.equal(paid.overview.funds.availableFen, 1250);
  delete state.v3FormalWithdrawRequests.find(r=>r._id===requestId).evidenceRef;
  const damaged = await setup(state, "p", end);
  record("missingTrace", state, "p", end);
  assert.equal(damaged.overview.financeUnavailable, true); assert.equal(damaged.overview.funds, null);
  assert.equal(damaged.overview.counts.direct, 1);
  assert.equal(weeklySettlementDate(new Date("2026-10-27T14:00:00Z")), "2026-10-28");
  assert.equal(weeklySettlementDate(new Date("2026-10-27T14:00:00.001Z")), "2026-11-04");
  assert.equal(monthOf(new Date("2026-10-31T16:00:00Z")), "2026-11");
  assert.equal(JSON.stringify(present(monthly, parent, { view: "sources" })).includes("V3_MEMBER:p"), false);
  console.log("PASS offline team dashboard: verified receipts, DIRECT/TEAM/PEER/NATIONAL, relation scopes, members, wallet, privacy, periods, duplicate posting and failed evidence");
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { main };
