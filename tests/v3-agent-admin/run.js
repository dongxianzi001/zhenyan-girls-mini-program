const assert = require("assert");
const Module = require("module");

const timestamp = new Date("2026-10-01T00:00:00Z");
const state = {
  users: [{ _id: "member" }, { _id: "legacy" }],
  v3EconomicMembers: [{ _id: "V3_MEMBER:member", domain: "V3", userId: "member", identityLevel: "DISTRICT", lifetimePerformanceFen: 10000000 }],
  v3InitialMemberIdentities: [{ _id: "INITIAL_MEMBER:member", domain: "V3", userId: "member", memberId: "V3_MEMBER:member", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: timestamp, effectiveAt: timestamp }],
  v3ReferralRelations: [{ domain: "V3", referrerMemberId: "V3_MEMBER:member" }, { domain: "V2", referrerMemberId: "V3_MEMBER:member" }],
  v3DirectRecruitQualifications: [{ domain: "V3", referrerMemberId: "V3_MEMBER:member" }]
};
let authorized = true;
let grantArgs;
const db = { command: { in: (values) => ({ $in: values }), nin: (values) => ({ $nin: values }), or: (...queries) => ({ $or: queries }) },
  RegExp: function ({ regexp, options }) { return new RegExp(regexp, options); }, collection(name) {
  let filter = {};
  let offset = 0; let limit = 100;
  const match = (row, expression) => Object.entries(expression).every(([key, value]) => key === "$or"
    ? value.some((part) => match(row, part)) : value instanceof RegExp ? value.test(row[key] || "")
      : value && value.$in ? value.$in.includes(row[key]) : value && value.$nin ? !value.$nin.includes(row[key]) : row[key] === value);
  const matches = () => (state[name] || []).filter((row) => match(row, filter));
  const query = { where(value) { filter = value; return query; }, limit(value) { limit = value; return query; },
    orderBy() { return query; }, skip(value) { offset = value; return query; },
    async get() { return { data: matches().slice(offset, offset + limit) }; }, async count() { return { total: matches().length }; } };
  return query;
} };
const cloud = { init() {}, database: () => db };
const original = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return cloud;
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: authorized, identity: { uid: "admin" } }) };
    if (name === "./_shared/v3-manual-grant") return { approveV3ManualGrant: async (args) => { grantArgs = args; return { created: true }; } };
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminAgentApi/index.js");
} finally { Module.prototype.require = original; }

async function main() {
  const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  const before = structuredClone(state);
  let result = await api.main({ action: "getV3AgentDetail", userId: "member" }, context);
  assert.deepStrictEqual(result.data, { enrolled: true, identityLevel: "DISTRICT", identityLevelSince: null,
    lifetimePerformanceFen: 10000000, directCount: 1, processedQualifiedDirectCount: 1 });
  result = await api.main({ action: "getV3AgentDetail", userId: "legacy" }, context);
  assert.deepStrictEqual(result.data, { enrolled: false });
  assert.deepStrictEqual((await api.main({ action: "getV3ReferralInfo", userId: "legacy" }, context)).data, { enrolled: false });
  assert.deepStrictEqual((await api.main({ action: "getV3ReferralInfo", userId: "member" }, context)).data,
    { enrolled: true, referrer: null, candidate: null, canAcceptInvite: false, directCount: 1 });
  const readReceipt = () => api.main({ action: "getV3ReferralInfo", userId: "member", includeReceipt: true }, context);
  assert.strictEqual((await readReceipt()).data.hasReceivedOrder, false);
  state.users.push({ _id: "parent", nickname: "推荐人", phone: "13800138000" });
  state.v3EconomicMembers.push({ _id: "V3_MEMBER:parent", domain: "V3", userId: "parent" });
  state.v3InitialMemberIdentities.push({ _id: "INITIAL_MEMBER:parent", domain: "V3", userId: "parent", memberId: "V3_MEMBER:parent", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: timestamp, effectiveAt: timestamp });
  state.users[0].status = "active";
  state.v3ReferralCandidates = [{ _id: "V3_CANDIDATE:V3_MEMBER:member", domain: "V3", memberId: "V3_MEMBER:member", referrerMemberId: "V3_MEMBER:parent" }];
  result = await api.main({ action: "getV3ReferralInfo", userId: "member" }, context);
  assert.strictEqual(result.data.referrer, null);
  assert.deepStrictEqual(result.data.candidate, { userId: "parent", nickname: "推荐人" });
  assert.strictEqual((await readReceipt()).data.bindingStatus, "PENDING");
  state.orders = [{ _id: "first", orderNo: "20261001001", economicDomain: "V3", buyerUserId: "member", buyerMemberId: "V3_MEMBER:member", status: "RECEIVED", receivedAt: timestamp }];
  assert.strictEqual((await api.main({ action: "getV3ReferralInfo", userId: "member" }, context)).data.candidate, null);
  assert.strictEqual((await readReceipt()).data.reason, "RECEIPT_EVIDENCE_INVALID");
  state.v3EconomicEvents = [{ _id: "ORDER_RECEIVED:first", domain: "V3", type: "ORDER_RECEIVED", orderId: "first", buyerUserId: "member",
    buyerMemberId: "V3_MEMBER:member", receivedAt: timestamp, ancestorMemberIds: [] }];
  assert.strictEqual((await readReceipt()).data.reason, "RECEIPT_UNBOUND_REVIEW");
  delete state.v3ReferralCandidates;
  const received = (await readReceipt()).data;
  assert.strictEqual(received.reason, "NO_REFERRER_AT_RECEIPT");
  assert.deepStrictEqual(received.firstReceipt, { orderId: "first", orderNo: "20261001001", receivedAt: timestamp });
  delete state.v3EconomicEvents;
  delete state.orders; delete state.v3ReferralCandidates; delete state.users[0].status;
  state.v3EconomicMembers[0].referrerMemberId = "V3_MEMBER:parent";
  state.v3ReferralRelations.push({ _id: "V3_RELATION:V3_MEMBER:member", domain: "V3", memberId: "V3_MEMBER:member", referrerMemberId: "V3_MEMBER:parent", boundAt: timestamp });
  result = await api.main({ action: "getV3ReferralInfo", userId: "member" }, context);
  assert.deepStrictEqual(result.data.referrer, { userId: "parent", nickname: "推荐人", boundAt: timestamp });
  state.v3ReferralRelations[state.v3ReferralRelations.length - 1].referrerMemberId = "V3_MEMBER:other";
  assert.strictEqual((await api.main({ action: "getV3ReferralInfo", userId: "member" }, context)).code, "V3_REFERRAL_INCONSISTENT");
  state.v3ReferralRelations.pop(); delete state.v3EconomicMembers[0].referrerMemberId; state.v3EconomicMembers.pop(); state.v3InitialMemberIdentities.pop(); state.users.pop();
  const savedRelations = state.v3ReferralRelations;
  state.users.push({ _id: "child", nickname: "直属会员", phone: "13800138000" });
  state.v3EconomicMembers.push({ _id: "V3_MEMBER:child", domain: "V3", userId: "child", identityLevel: "MEMBER", referrerMemberId: "V3_MEMBER:member" });
  state.v3InitialMemberIdentities.push({ _id: "INITIAL_MEMBER:child", domain: "V3", userId: "child", memberId: "V3_MEMBER:child", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: timestamp, effectiveAt: timestamp });
  state.v3ReferralRelations = [{ _id: "V3_RELATION:V3_MEMBER:child", domain: "V3", memberId: "V3_MEMBER:child", referrerMemberId: "V3_MEMBER:member", boundAt: timestamp }];
  result = await api.main({ action: "listV3DirectMembers", userId: "member" }, context);
  assert.deepStrictEqual(result.data.list, [{ userId: "child", nickname: "直属会员", syntheticTestMember: false, identityLevel: "MEMBER", boundAt: timestamp }]);
  state.users.pop();
  assert.strictEqual((await api.main({ action: "listV3DirectMembers", userId: "member" }, context)).code, "V3_REFERRAL_INCONSISTENT");
  state.v3EconomicMembers[state.v3EconomicMembers.length - 1].isTestData = true;
  result = await api.main({ action: "listV3DirectMembers", userId: "member" }, context);
  assert.strictEqual(result.data.list[0].nickname, "隔离测试会员");
  assert.strictEqual(result.data.list[0].syntheticTestMember, true);
  state.v3EconomicMembers[state.v3EconomicMembers.length - 1].referrerMemberId = "V3_MEMBER:other";
  assert.strictEqual((await api.main({ action: "listV3DirectMembers", userId: "member" }, context)).code, "V3_REFERRAL_INCONSISTENT");
  state.v3ReferralRelations = savedRelations; state.v3EconomicMembers.pop(); state.v3InitialMemberIdentities.pop();
  result = await api.main({ action: "listV3Agents" }, context);
  assert.strictEqual(result.data.total, 1);
  assert.deepStrictEqual(result.data.list.map((row) => [row._id, row.identityLevel, row.lifetimePerformanceFen]), [["member", "DISTRICT", 10000000]]);
  assert.strictEqual((await api.main({ action: "listV3Agents", level: "CITY" }, context)).data.total, 0);
  assert.strictEqual((await api.main({ action: "listV3Agents", level: "unknown" }, context)).code, "INVALID_LEVEL");
  state.users[0].nickname = "测试会员";
  assert.strictEqual((await api.main({ action: "listV3Agents", keyword: "测试" }, context)).data.total, 1);
  assert.strictEqual((await api.main({ action: "listV3Agents", keyword: "不存在" }, context)).data.total, 0);
  state.v3ManualGradeGrants = [
    { _id: "one", domain: "V3", memberId: "V3_MEMBER:member", effectiveMonth: "2026-12", targetLevel: "CITY", status: "APPROVED", approvedBy: "admin", privateField: "hidden" },
    { _id: "other", domain: "V3", memberId: "V3_MEMBER:legacy", effectiveMonth: "2026-12", targetLevel: "CITY" },
    { _id: "v2", domain: "V2", memberId: "V3_MEMBER:member", effectiveMonth: "2026-12", targetLevel: "CITY" }
  ];
  result = await api.main({ action: "listManualV3Grades", userId: "member" }, context);
  assert.strictEqual(result.data.total, 1);
  assert.strictEqual(result.data.list[0]._id, "one");
  assert.strictEqual(result.data.list[0].privateField, undefined);
  assert.strictEqual((await api.main({ action: "listManualV3Grades", userId: "missing" }, context)).code, "USER_NOT_FOUND");
  delete state.v3ManualGradeGrants;
  result = await api.main({ action: "approveManualV3Grade", userId: "member", targetLevel: "CITY", effectiveMonth: "2027-01" }, context);
  assert.strictEqual(result.code, "V3_MONTH_CONTROL_NOT_READY");
  assert.strictEqual(grantArgs, undefined);
  state.v3MonthlyPromotionControl = [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true }];
  authorized = false;
  assert.strictEqual((await api.main({ action: "approveManualV3Grade", userId: "member" }, context)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual(grantArgs, undefined);
  authorized = true;
  result = await api.main({ action: "approveManualV3Grade", userId: "member", targetLevel: "CITY", effectiveMonth: "2027-01", operatorId: "forged", now: "2000-01-01" }, context);
  assert.strictEqual(result.success, true);
  assert.strictEqual(grantArgs.operatorId, "admin");
  assert.strictEqual(grantArgs.userId, "member");
  assert.strictEqual(grantArgs.now, undefined);
  assert.strictEqual(grantArgs.runtimeContext, context);
  assert.strictEqual((await api.main({ action: "approveManualV3Grade", userId: "member" }, { namespace: "invalid" })).code, "TEST_ENVIRONMENT_REQUIRED");
  delete state.v3MonthlyPromotionControl;
  delete state.users[0].nickname;
  state.v3EconomicMembers.push({ _id: "V3_MEMBER:probe", domain: "V3", userId: "probe", identityLevel: "MEMBER", lifetimePerformanceFen: 0, isTestData: true });
  state.v3InitialMemberIdentities.push({ _id: "INITIAL_MEMBER:probe", domain: "V3", userId: "probe", memberId: "V3_MEMBER:probe", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: timestamp, effectiveAt: timestamp });
  result = await api.main({ action: "listV3Agents", page: 2, pageSize: 1 }, context);
  assert.strictEqual(result.data.total, 2);
  assert.strictEqual(result.data.list[0].syntheticTestMember, true);
  state.v3EconomicMembers.pop(); state.v3InitialMemberIdentities.pop();
  for (let i = 0; i < 101; i += 1) state.users.push({ _id: `search-${i}`, nickname: "共同名称" });
  assert.strictEqual((await api.main({ action: "listV3Agents", keyword: "共同" }, context)).code, "SEARCH_TOO_BROAD");
  state.users.splice(2);
  authorized = false;
  assert.strictEqual((await api.main({ action: "getV3AgentDetail", userId: "member" }, context)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual((await api.main({ action: "getV3ReferralInfo", userId: "member" }, context)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual((await api.main({ action: "listV3DirectMembers", userId: "member" }, context)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual((await api.main({ action: "listManualV3Grades", userId: "member" }, context)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual((await api.main({ action: "listV3Agents" }, context)).code, "ADMIN_FORBIDDEN");
  authorized = true;
  state.v3InitialMemberIdentities[0].memberId = "V3_MEMBER:other";
  assert.strictEqual((await api.main({ action: "getV3AgentDetail", userId: "member" }, context)).code, "V3_MEMBER_INCONSISTENT");
  assert.strictEqual((await api.main({ action: "listV3Agents" }, context)).code, "V3_MEMBER_INCONSISTENT");
  state.v3InitialMemberIdentities[0].memberId = "V3_MEMBER:member";
  assert.deepStrictEqual(state, before);
  assert.strictEqual((await api.main({ action: "getV3AgentDetail", userId: "member" }, { namespace: "invalid" })).code, "TEST_ENVIRONMENT_REQUIRED");

  const production = { namespace: "cloud1-d0gg4j781065160fc" };
  const formalScope = { fundDomain: "FORMAL", isTestData: false };
  const simulatedScope = { fundDomain: "TEST_SIMULATION", isTestData: true };
  const detailEvent = { action: "getV3AgentDetail", userId: "member", V3_FORMAL_ADMIN_RELEASE: "enabled" };
  process.env.TCB_ENV = production.namespace;
  delete process.env.SCF_NAMESPACE;
  delete process.env.V3_FORMAL_ADMIN_RELEASE;
  delete process.env.V3_FORMAL_MONTHLY_RELEASE;
  assert.strictEqual((await api.main(detailEvent, production)).code, "TEST_ENVIRONMENT_REQUIRED");
  process.env.V3_FORMAL_ADMIN_RELEASE = "enabled";
  authorized = false;
  assert.strictEqual((await api.main(detailEvent, production)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual((await api.main({ action: "listV3Agents" }, production)).code, "ADMIN_FORBIDDEN");
  authorized = true;
  assert.strictEqual((await api.main({ action: "approveManualV3Grade" }, production)).code, "INVALID_REQUEST");
  assert.strictEqual((await api.main({ action: "repairPerformanceForOrder" }, production)).code, "INVALID_REQUEST");
  assert.strictEqual((await api.main(detailEvent, production)).code, "V3_MEMBER_INCONSISTENT");
  Object.assign(state.v3EconomicMembers[0], formalScope);
  Object.assign(state.v3InitialMemberIdentities[0], formalScope);
  Object.assign(state.v3ReferralRelations[0], simulatedScope);
  Object.assign(state.v3DirectRecruitQualifications[0], simulatedScope);
  const childId = "V3_MEMBER:child";
  state.users.push({ _id: "child", nickname: "正式直属会员", phone: "13800138000" });
  state.v3EconomicMembers.push({ ...formalScope, _id: childId, domain: "V3", userId: "child", identityLevel: "MEMBER", lifetimePerformanceFen: 0, referrerMemberId: "V3_MEMBER:member" });
  state.v3InitialMemberIdentities.push({ ...state.v3InitialMemberIdentities[0], _id: "INITIAL_MEMBER:child", userId: "child", memberId: childId });
  state.v3ReferralRelations.push({ ...formalScope, _id: `V3_RELATION:${childId}`, domain: "V3", memberId: childId, referrerMemberId: "V3_MEMBER:member", boundAt: timestamp });
  const formalBefore = structuredClone(state);
  result = await api.main(detailEvent, production);
  assert.strictEqual(result.data.formalV3, true);
  assert.strictEqual(result.data.canApproveManualGrade, false);
  assert.strictEqual(result.data.directCount, 1);
  assert.strictEqual(result.data.processedQualifiedDirectCount, 0);
  result = await api.main({ action: "listV3DirectMembers", userId: "member" }, production);
  assert.strictEqual(result.data.formalV3, true);
  assert.strictEqual(result.data.total, 1);
  assert.strictEqual(result.data.list[0].nickname, "正式直属会员");
  assert(!JSON.stringify(result).includes("13800138000"));
  result = await api.main({ action: "getV3ReferralInfo", userId: "child" }, production);
  assert.strictEqual(result.data.formalV3, true);
  assert.strictEqual(result.data.referrer.userId, "member");
  assert.deepStrictEqual(state, formalBefore);
  state.v3EconomicMembers.push({ ...simulatedScope, _id: "V3_MEMBER:probe", domain: "V3", userId: "probe", identityLevel: "DISTRICT", lifetimePerformanceFen: 0 });
  const formalAgents = await api.main({ action: "listV3Agents", level: "DISTRICT" }, production);
  assert.strictEqual(formalAgents.data.formalV3, true);
  assert.strictEqual(formalAgents.data.total, 1);
  assert.deepStrictEqual(formalAgents.data.list.map((row) => row._id), ["member"]);
  const searched = await api.main({ action: "listV3Agents", keyword: "正式直属", level: "MEMBER" }, production);
  assert.strictEqual(searched.data.list[0].maskedPhone, "138****8000");
  assert(!JSON.stringify(searched).includes("13800138000"));
  const recordedGrant = { _id: "formal-grant", domain: "V3", memberId: "V3_MEMBER:member", effectiveMonth: "2027-01", targetLevel: "CITY", status: "APPROVED", approvedBy: "opaque-operator" };
  state.v3ManualGradeGrants = [{ ...recordedGrant, ...formalScope }, { ...recordedGrant, ...simulatedScope, _id: "simulated-grant" }];
  const formalGrants = (await api.main({ action: "listManualV3Grades", userId: "member" }, production)).data;
  assert.strictEqual(formalGrants.formalV3, true);
  assert.strictEqual(formalGrants.total, 1);
  assert.strictEqual(formalGrants.list[0]._id, "formal-grant");
  assert(!JSON.stringify(formalGrants).includes("opaque-operator"));
  process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
  process.env.V3_FORMAL_MONTHLY_RELEASE = "enabled";
  assert.strictEqual((await api.main(detailEvent, production)).data.canApproveManualGrade, true);
  const approval = { action: "approveManualV3Grade", userId: "member", targetLevel: "CITY", effectiveMonth: "2027-01" };
  assert.strictEqual((await api.main(approval, production)).code, "V3_MONTH_CONTROL_NOT_READY");
  state.v3MonthlyPromotionControl = [{ ...formalScope, _id: "V3_PROMOTION_CONTROL", domain: "V3", receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true }];
  assert.strictEqual((await api.main(approval, production)).data.created, true);
  assert.strictEqual(grantArgs.formal, true);
  Object.assign(state.v3InitialMemberIdentities[1], simulatedScope);
  assert.strictEqual((await api.main({ action: "listV3DirectMembers", userId: "member" }, production)).code, "V3_REFERRAL_INCONSISTENT");
  assert.strictEqual((await api.main({ action: "listV3Agents", level: "MEMBER" }, production)).code, "V3_MEMBER_INCONSISTENT");
  console.log("V3 admin agent detail tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
