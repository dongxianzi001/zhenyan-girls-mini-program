const assert = require("assert");
const Module = require("module");
const now = new Date("2026-10-31T00:00:00Z");
let state = {
  users: [{ _id: "b", openid: "wx-b", inviteCode: "BUYER123", status: "active", referrerUserId: "legacy", phone: "13900000000" }, { _id: "p", openid: "wx-p", inviteCode: "PARENT12", status: "active", nickname: "parent", phone: "13800000000" }],
  v3EconomicMembers: ["b", "p"].map((id) => ({ _id: `V3_MEMBER:${id}`, domain: "V3", userId: id, identityLevel: "MEMBER", lifetimePerformanceFen: id === "p" ? 995000 : 0 })),
  v3InitialMemberIdentities: ["b", "p"].map((id) => ({ _id: `INITIAL_MEMBER:${id}`, domain: "V3", userId: id, memberId: `V3_MEMBER:${id}`, type: "INITIAL_MEMBER", level: "MEMBER", createdAt: now, effectiveAt: now })),
  v3ReferralCandidates: [], v3ReferralRelations: [], v3DirectRecruitQualifications: [], v3SimulatedTeamRewards: [
    { _id: "my", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, beneficiaryMemberId: "V3_MEMBER:b", amountFen: 2250, settlementDate: "2026-11-04", status: "PENDING_WEEKLY_SETTLEMENT" },
    { _id: "other", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, beneficiaryMemberId: "V3_MEMBER:p", amountFen: 9999 },
    { _id: "formal", domain: "V3", fundDomain: "FORMAL", isTestData: false, beneficiaryMemberId: "V3_MEMBER:b", amountFen: 8888 }
  ], v3SimulatedDirectRewards: [
    { _id: "direct-my", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, beneficiaryMemberId: "V3_MEMBER:b", amountFen: 199000, settlementDate: "2026-11-04", status: "PENDING_WEEKLY_SETTLEMENT" },
    { _id: "direct-other", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, beneficiaryMemberId: "V3_MEMBER:p", amountFen: 9999 },
    { _id: "direct-formal", domain: "V3", fundDomain: "FORMAL", isTestData: false, beneficiaryMemberId: "V3_MEMBER:b", amountFen: 8888 },
    { _id: "direct-untrusted", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: false, beneficiaryMemberId: "V3_MEMBER:b", amountFen: 7777 }
  ], orders: [{ _id: "legacy", openid: "wx-b", status: "RECEIVED" }], referralCandidates: [{ _id: "old" }], referralRelations: [{ _id: "old-relation", referrerUserId: "b" }]
};
function collection(data, name) {
  let filter = {};
  let limit = Infinity;
  let offset = 0;
  const matching = () => (data[name] || []).filter((row) => Object.entries(filter).every(([key, value]) => {
    if (value?.nin) return !value.nin.includes(row[key]);
    return Array.isArray(row[key]) ? row[key].includes(value) : row[key] === value;
  }));
  const query = { where(value) { filter = value; return query; }, limit(value) { limit = value; return query; }, skip(value) { offset = value; return query; }, orderBy() { return query; },
    async count() { return { total: matching().length }; }, async get() { return { data: matching().slice(offset, offset + Math.min(limit, 50)) }; },
    doc(id) { return { async update({ data: update }) { Object.assign(data[name].find((row) => row._id === id), update); } }; },
    async add({ data: value }) { data[name].push(value); return { _id: value._id }; } };
  return query;
}
const db = { command: { in: (values) => values, nin: (values) => ({ nin: values }) }, serverDate: () => now, collection: (name) => collection(state, name), async runTransaction(callback) {
  const copy = structuredClone(state); const result = await callback({ collection: (name) => collection(copy, name) }); state = copy; return { result };
} };
let openid = "wx-b";
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: openid }) };
const original = Module.prototype.require;
let api;
try { Module.prototype.require = function (name) { return name === "wx-server-sdk" ? cloud : original.apply(this, arguments); }; api = require("../../cloudfunctions/referralApi/index.js"); }
finally { Module.prototype.require = original; }
async function main() {
  const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  let qrArgs, uploadPath, qrCalls = 0;
  state.users[0].inviteQrFileId = "legacy-qr";
  cloud.openapi = { wxacode: { async getUnlimited(args) { qrCalls++; qrArgs = args; return { buffer: Buffer.from("test") }; } } };
  cloud.uploadFile = async ({ cloudPath }) => { uploadPath = cloudPath; return { fileID: "test-qr" }; };
  const qr = await api.main({ action: "getMyInviteQrCode", envVersion: "release" }, context);
  assert.strictEqual(qr.data.fileID, "test-qr");
  assert.strictEqual(qrArgs.envVersion, "develop");
  assert.match(uploadPath, /^invite-qrcodes-test-v3\/[0-9a-f]{32}\.png$/);
  assert.strictEqual(state.users[0].inviteQrFileId, "legacy-qr");
  assert.strictEqual((await api.main({ action: "getMyInviteQrCode" }, context)).data.fileID, "test-qr");
  assert.strictEqual(qrCalls, 1);
  openid = "wx-p";
  cloud.openapi.wxacode.getUnlimited = async () => { throw Object.assign(new Error("permission denied"), { errCode: -604101 }); };
  const qrError = await api.main({ action: "getMyInviteQrCode" }, context);
  assert.strictEqual(qrError.code, "INVITE_QR_PERMISSION_MISSING");
  assert.strictEqual(state.users[1].testInviteQrFileId, undefined);
  openid = "wx-b";
  let simulated = await api.main({ action: "listMyV3SimulatedTeamRewards", userId: "p" }, context);
  assert.deepStrictEqual(simulated.data.list.map((row) => [row._id, row.amountFen]), [["my", 2250]]);
  assert.strictEqual(simulated.data.total, 1);
  simulated = await api.main({ action: "listMyV3SimulatedDirectRewards", userId: "p" }, context);
  assert.deepStrictEqual(simulated.data.list.map((row) => [row._id, row.amountFen]), [["direct-my", 199000]]);
  assert.strictEqual(simulated.data.total, 1);
  let response = await api.main({ action: "getMyReferralInfo" }, context);
  assert.strictEqual(response.success, true);
  assert.strictEqual(response.data.referrer, null);
  assert.strictEqual(response.data.directCount, 0);
  assert.strictEqual(response.data.canAcceptInvite, true);
  assert.strictEqual(response.data.inviteUnavailableReason, "");
  state.users[0].status = "disabled";
  response = await api.main({ action: "getMyReferralInfo" }, context);
  assert.strictEqual(response.data.canAcceptInvite, false);
  assert.strictEqual(response.data.inviteUnavailableReason, "ACCOUNT_INACTIVE");
  state.users[0].status = "active";
  state.orders.push({ _id: "received-test", economicDomain: "V3", buyerMemberId: "V3_MEMBER:b", status: "RECEIVED" });
  response = await api.main({ action: "getMyReferralInfo" }, context);
  assert.strictEqual(response.data.inviteUnavailableReason, "WINDOW_CLOSED");
  assert.strictEqual(response.data.receiptReferralStatus, "RECEIVED_UNBOUND");
  assert.strictEqual((await api.main({ action: "verifyInvite", inviteCode: "PARENT12" }, context)).code, "INVITE_WINDOW_CLOSED");
  state.orders.pop();
  for (const status of ["PENDING_PAYMENT", "PAID", "SHIPPED"]) {
    state.orders.push({ _id: "first-order", economicDomain: "V3", buyerMemberId: "V3_MEMBER:b", status });
    const before = structuredClone(state);
    const preview = await api.main({ action: "verifyInvite", inviteCode: "parent12" }, context);
    assert.deepStrictEqual(preview.data.candidate, { referrerUserId: "p", nickname: "parent", avatarUrl: "", identityLevel: "MEMBER" });
    assert.deepStrictEqual(state, before, "verification must be read-only");
    state.orders.pop();
  }
  assert.strictEqual((await api.main({ action: "verifyInvite", inviteCode: "BUYER123" }, context)).code, "REFERRAL_SELF_NOT_ALLOWED");
  assert.strictEqual((await api.main({ action: "verifyInvite", inviteCode: "MISSING1" }, context)).code, "REFERRAL_INVITE_INVALID");
  assert.strictEqual((await api.main({ action: "acceptInvite", inviteCode: "PARENT12", expectedReferrerUserId: "changed" }, context)).code, "REFERRAL_INVITE_CHANGED");
  assert.equal(state.v3ReferralCandidates.length, 0);
  response = await api.main({ action: "acceptInvite", inviteCode: "PARENT12", expectedReferrerUserId: "p", openid: "wx-p", userId: "p" }, context);
  assert.strictEqual(response.success, true);
  assert.strictEqual(state.v3ReferralCandidates[0].memberId, "V3_MEMBER:b");
  assert.deepStrictEqual(state.referralCandidates, [{ _id: "old" }]);
  state.users.push({ _id: "other", openid: "wx-other", inviteCode: "OTHER123", status: "active" });
  state.v3EconomicMembers.push({ _id: "V3_MEMBER:other", domain: "V3", userId: "other", identityLevel: "MEMBER", lifetimePerformanceFen: 0 });
  state.v3InitialMemberIdentities.push({ _id: "INITIAL_MEMBER:other", domain: "V3", userId: "other", memberId: "V3_MEMBER:other", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: now, effectiveAt: now });
  response = await api.main({ action: "acceptSharedInvite", inviteCode: "OTHER123" }, context);
  assert.strictEqual(response.data.reason, "CANDIDATE_EXISTS");
  assert.strictEqual(state.v3ReferralCandidates[0].referrerMemberId, "V3_MEMBER:p");
  response = await api.main({ action: "getMyReferralInfo" }, context);
  assert.strictEqual(response.data.candidate.nickname, "parent");
  assert.strictEqual(response.data.referrer, null);
  state.v3EconomicMembers[0].referrerMemberId = "V3_MEMBER:p";
  state.v3ReferralRelations.push({ _id: "V3_RELATION:V3_MEMBER:b", domain: "V3", memberId: "V3_MEMBER:b", referrerMemberId: "V3_MEMBER:p", boundAt: now });
  response = await api.main({ action: "getMyReferralInfo" }, context);
  assert.strictEqual(response.data.referrer.nickname, "parent");
  assert.strictEqual(response.data.canAcceptInvite, false);
  assert.strictEqual(response.data.inviteUnavailableReason, "BOUND");
  assert.strictEqual((await api.main({ action: "verifyInvite", inviteCode: "PARENT12" }, context)).code, "REFERRAL_ALREADY_BOUND");
  openid = "wx-p";
  const detail = await api.main({ action: "getMyV3TeamMember", targetUserId: "b", userId: "other" }, context);
  assert.strictEqual(detail.success, true);
  assert.strictEqual(detail.data.member.nickname, "微信用户");
  assert.strictEqual(detail.data.member.depth, 1);
  assert.strictEqual(detail.data.member.contactPhone, undefined);
  assert.ok(!JSON.stringify(detail.data).includes("13900000000"));
  assert.strictEqual((await api.main({ action: "getMyV3TeamMember", targetUserId: "other" }, context)).code, "FORBIDDEN");
  assert.strictEqual((await api.main({ action: "getMyV3TeamMember", targetUserId: "p" }, context)).code, "INVALID_REQUEST");
  const otherMember = state.v3EconomicMembers.find((item) => item.userId === "other");
  otherMember.referrerMemberId = "V3_MEMBER:b";
  state.v3ReferralRelations.push({ _id: "V3_RELATION:V3_MEMBER:other", domain: "V3", memberId: "V3_MEMBER:other", referrerMemberId: "V3_MEMBER:b", boundAt: now });
  const indirect = await api.main({ action: "getMyV3TeamMember", targetUserId: "other" }, context);
  assert.strictEqual(indirect.data.member.depth, 2);
  state.v3ReferralRelations[state.v3ReferralRelations.length - 1].referrerMemberId = "V3_MEMBER:p";
  assert.strictEqual((await api.main({ action: "getMyV3TeamMember", targetUserId: "other" }, context)).code, "V3_REFERRAL_INCONSISTENT");
  state.v3ReferralRelations.pop(); delete otherMember.referrerMemberId;
  response = await api.main({ action: "listMyDirectReferrals" }, context);
  assert.strictEqual(response.success, true);
  assert.strictEqual(response.data.total, 1);
  assert.strictEqual(response.data.list[0]._id, "b");
  state.users.push({ _id: "grand", openid: "grand", nickname: "grandchild" });
  state.v3EconomicMembers.push({ _id: "V3_MEMBER:grand", domain: "V3", userId: "grand", identityLevel: "MEMBER", referrerMemberId: "V3_MEMBER:b" });
  state.v3ReferralRelations.push({ _id: "V3_RELATION:V3_MEMBER:grand", domain: "V3", memberId: "V3_MEMBER:grand", referrerMemberId: "V3_MEMBER:b", boundAt: now });
  response = await api.main({ action: "listMyV3Team", userId: "b" }, context);
  assert.strictEqual(response.data.total, 2);
  assert.deepStrictEqual(response.data.list.map((row) => [row._id, row.depth]), [["b", 1], ["grand", 2]]);
  assert.ok(!JSON.stringify(response.data).includes("13900000000"));
  response = await api.main({ action: "listMyV3Team", scope: "direct" }, context);
  assert.strictEqual(response.data.total, 1);
  Object.assign(state.v3ReferralRelations[0], { fundDomain: "FORMAL", isTestData: false });
  for (const action of ["listMyDirectReferrals", "listMyV3Team"]) {
    const isolated = await api.main({ action }, context);
    assert.strictEqual(isolated.success, true);
    assert.strictEqual(isolated.data.total, 0, `${action} must exclude the formal edge and its descendants`);
  }
  assert.strictEqual((await api.main({ action: "getMyReferralInfo" }, context)).data.directCount, 0);
  assert.strictEqual((await api.main({ action: "getMyV3Growth" }, context)).data.directCount, 0);
  delete state.v3ReferralRelations[0].fundDomain;
  delete state.v3ReferralRelations[0].isTestData;
  openid = "wx-b";
  response = await api.main({ action: "listMyV3Team", userId: "p" }, context);
  assert.deepStrictEqual(response.data.list.map((row) => row._id), ["grand"]);
  openid = "wx-p";
  state.v3ReferralRelations.push({ _id: "V3_RELATION:V3_MEMBER:p", domain: "V3", memberId: "V3_MEMBER:p", referrerMemberId: "V3_MEMBER:grand", boundAt: now });
  assert.strictEqual((await api.main({ action: "listMyV3Team" }, context)).code, "V3_REFERRAL_INCONSISTENT");
  state.v3ReferralRelations.splice(1, 2);
  for (let index = 0; index < 64; index++) {
    const id = `child-${index}`;
    state.users.push({ _id: id, openid: id, nickname: id, status: index % 2 ? "disabled" : "active", participantStatus: "INACTIVE" });
    state.v3EconomicMembers.push({ _id: `V3_MEMBER:${id}`, domain: "V3", userId: id, referrerMemberId: "V3_MEMBER:p" });
    state.v3ReferralRelations.push({ _id: `V3_RELATION:V3_MEMBER:${id}`, domain: "V3", memberId: `V3_MEMBER:${id}`, referrerMemberId: "V3_MEMBER:p", boundAt: now });
  }
  response = await api.main({ action: "listMyDirectReferrals", page: 2, pageSize: 20 }, context);
  assert.strictEqual(response.data.total, 33);
  assert.strictEqual(response.data.list.length, 13);
  assert.strictEqual(response.data.hasMore, false);
  const all = await api.main({ action: "listMyDirectReferrals", page: 2, pageSize: 50, includeInactive: true }, context);
  assert.strictEqual(all.data.total, 65);
  assert.strictEqual(all.data.list.length, 15);
  state.v3ReferralRelations.splice(1);
  state.v3DirectRecruitQualifications.push({ _id: "V3_RECRUIT:V3_MEMBER:b", domain: "V3", memberId: "V3_MEMBER:b", referrerMemberId: "V3_MEMBER:p" });
  response = await api.main({ action: "getMyV3Growth", userId: "b" }, context);
  assert.deepStrictEqual(response.data, { identityLevel: "MEMBER", lifetimePerformanceFen: 995000, directCount: 1, processedQualifiedDirectCount: 1 });
  const baseline = "V3-BUSINESS-BASELINE-20261031-REV2";
  state.v3EconomicEvents = [{ _id: "ORDER_RECEIVED:valid", domain: "V3", type: "ORDER_RECEIVED", baseline, orderId: "valid", buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", ancestorMemberIds: ["V3_MEMBER:p"], amountFen: 45000, receivedAt: now },
    { _id: "ORDER_RECEIVED:other", domain: "V3", type: "ORDER_RECEIVED", baseline, orderId: "other", buyerMemberId: "V3_MEMBER:other", buyerUserId: "other", ancestorMemberIds: ["V3_MEMBER:another"], amountFen: 100, receivedAt: now }];
  state.orders.push({ _id: "valid", economicDomain: "V3", businessBaseline: baseline, status: "RECEIVED", buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", goodsAmountFen: 45000, receivedAt: now, addressSnapshot: { phone: "13900000000", detailAddress: "synthetic-private-address" } });
  response = await api.main({ action: "listMyV3ReceivedTeamOrders", userId: "other" }, context);
  assert.strictEqual(response.success, true);
  assert.deepStrictEqual(response.data.list, [{ _id: "valid", amountFen: 45000, receivedAt: now }]);
  assert.ok(!JSON.stringify(response.data).includes("13900000000"));
  assert.ok(!JSON.stringify(response.data).includes("synthetic-private-address"));
  state.v3EconomicEvents.push({ ...state.v3EconomicEvents[0], _id: "ORDER_RECEIVED:valid2", orderId: "valid2" });
  state.orders.push({ ...state.orders[state.orders.length - 1], _id: "valid2" });
  response = await api.main({ action: "listMyV3ReceivedTeamOrders", page: 1, pageSize: 1 }, context);
  assert.strictEqual(response.data.hasMore, true);
  assert.deepStrictEqual(response.data.list.map((row) => row._id), ["valid"]);
  response = await api.main({ action: "listMyV3ReceivedTeamOrders", page: 2, pageSize: 1 }, context);
  assert.strictEqual(response.data.hasMore, false);
  assert.deepStrictEqual(response.data.list.map((row) => row._id), ["valid2"]);
  state.orders[state.orders.length - 1].economicDomain = "V2";
  response = await api.main({ action: "listMyV3ReceivedTeamOrders" }, context);
  assert.strictEqual(response.code, "V3_ORDER_EVIDENCE_INVALID");
  state.orders[state.orders.length - 1].economicDomain = "V3";
  openid = "wx-b";
  response = await api.main({ action: "listMyV3ReceivedTeamOrders", userId: "p" }, context);
  assert.deepStrictEqual(response.data.list, []);
  openid = "wx-p";
  state.v3EconomicMembers[1].lifetimePerformanceFen = -1;
  assert.strictEqual((await api.main({ action: "getMyV3Growth" }, context)).code, "V3_MEMBER_INCONSISTENT");
  assert.strictEqual((await api.main({ action: "acceptInvite", inviteCode: "PARENT12" })).code, "TEST_ENVIRONMENT_REQUIRED");
  await testFormalViews();
  console.log("V3 referral API integration tests passed");
}

async function testFormalViews() {
  const namespace = "cloud1-d0gg4j781065160fc";
  const variables = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_ORDER_RELEASE"];
  const saved = variables.map((key) => process.env[key]);
  const context = { namespace };
  const formal = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
  const simulation = { ...formal, fundDomain: "TEST_SIMULATION", isTestData: true };
  const members = ["p", "b", "child", "outsider"];
  const users = [...members, "probe"].map((id) => ({ _id: id, openid: `wx-${id}`, nickname: id,
    ...(id === "p" ? { inviteCode: "PARENT12" } : {}), status: "active", phone: "13900000000" }));
  users[0].testInviteQrFileId = "cloud://test/previous.png";
  users[0].formalInviteQrFileId = "cloud://test/incorrect.png";
  const relation = (id, domain) => ({ ...domain, _id: `V3_RELATION:V3_MEMBER:${id}`,
    memberId: `V3_MEMBER:${id}`, referrerMemberId: "V3_MEMBER:p", boundAt: now });
  const baseline = "V3-BUSINESS-BASELINE-20261031-REV2";
  const event = (id, domain) => ({ ...domain, _id: `ORDER_RECEIVED:${id}`, orderId: id, type: "ORDER_RECEIVED", baseline,
    buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", ancestorMemberIds: ["V3_MEMBER:p"], amountFen: 45000, receivedAt: now });
  state = { users,
    v3EconomicMembers: members.map((id) => ({ ...formal, _id: `V3_MEMBER:${id}`, userId: id,
      identityLevel: "MEMBER", referrerMemberId: id === "b" ? "V3_MEMBER:p" : id === "child" ? "V3_MEMBER:b" : null })),
    v3InitialMemberIdentities: members.map((id) => ({ ...formal, _id: `INITIAL_MEMBER:${id}`, userId: id,
      memberId: `V3_MEMBER:${id}`, type: "INITIAL_MEMBER", level: "MEMBER", createdAt: now, effectiveAt: now })),
    v3ReferralRelations: [relation("b", formal), { ...relation("child", formal), referrerMemberId: "V3_MEMBER:b" }, relation("probe", simulation)],
    v3ReferralCandidates: [],
    v3EconomicEvents: [event("legal", formal), event("probe", simulation)],
    orders: [{ ...formal, _id: "legal", economicDomain: "V3", status: "RECEIVED", businessBaseline: baseline,
      buyerUserId: "b", buyerMemberId: "V3_MEMBER:b", goodsAmountFen: 45000, receivedAt: now,
      addressSnapshot: { phone: "13900000000", detailAddress: "private" } }]
  };
  let qrCalls = 0;
  const qrFile = `cloud://${namespace}.fixture/invite-qrcodes-formal-v3/actual.png`;
  cloud.openapi.wxacode.getUnlimited = async (args) => {
    qrCalls++;
    assert.strictEqual(args.envVersion, "release");
    assert.strictEqual(args.checkPath, true);
    assert.strictEqual(args.scene, "inviteCode=PARENT12");
    return { buffer: Buffer.from("fixture") };
  };
  cloud.uploadFile = async ({ cloudPath }) => {
    assert.match(cloudPath, /^invite-qrcodes-formal-v3\/[0-9a-f]{32}\.png$/);
    return { fileID: qrFile };
  };
  try {
    process.env.TCB_ENV = namespace;
    delete process.env.SCF_NAMESPACE;
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    openid = "wx-p";
    const call = (action, data) => api.main({ action, ...data, userId: "forged" }, context);
    for (const action of ["listMyDirectReferrals", "listMyV3Team"]) {
      const result = await call(action, { scope: "direct" });
      assert.deepStrictEqual(result.data.list.map((row) => row._id), ["b"]);
      assert.ok(!JSON.stringify(result.data).includes("13900000000"));
    }
    const overview = (await call("listMyV3Team", { scope: "overview", pageSize: 1 })).data;
    assert.deepStrictEqual([overview.teamTotal, overview.directCount, overview.indirectCount, overview.inviteCode], [2, 1, 1, "PARENT12"]);
    assert.deepStrictEqual(overview.list.map((row) => row._id), ["b"]);
    assert.deepStrictEqual((await call("listMyV3Team")).data.list.map((row) => row._id), ["b"]);
    assert.strictEqual((await call("getMyV3TeamMember", { targetUserId: "b", scope: "direct" })).data.member.depth, 1);
    assert.strictEqual((await call("getMyV3TeamMember", { targetUserId: "child", scope: "direct" })).code, "FORBIDDEN");
    assert.strictEqual((await call("getMyV3TeamMember", { targetUserId: "child" })).code, "FORBIDDEN");
    assert.strictEqual((await call("getMyV3TeamMember", { targetUserId: "b" })).data.member.depth, 1);
    assert.strictEqual((await call("getMyV3TeamMember", { targetUserId: "outsider" })).code, "FORBIDDEN");
    const orders = await call("listMyV3ReceivedTeamOrders");
    assert.deepStrictEqual(orders.data.list, [{ _id: "legal", amountFen: 45000, receivedAt: now }]);
    assert.strictEqual((await call("listMyV3SimulatedDirectRewards")).code, "INVALID_REQUEST");
    assert.strictEqual((await call("getMyInviteQrCode", { envVersion: "develop" })).data.fileID, qrFile);
    assert.strictEqual((await call("getMyInviteQrCode")).data.fileID, qrFile);
    assert.strictEqual(qrCalls, 1);
    assert.strictEqual(state.users[0].testInviteQrFileId, "cloud://test/previous.png");
    openid = "wx-outsider";
    const receipt = { ...state.orders[0], _id: "received-no-relation", buyerMemberId: "V3_MEMBER:outsider", buyerUserId: "outsider" };
    state.orders.push(receipt);
    assert.strictEqual((await call("getMyReferralInfo")).data.receiptReferralStatus, "RECEIPT_REVIEW_REQUIRED");
    state.v3EconomicEvents.push({ ...event(receipt._id, formal), buyerMemberId: receipt.buyerMemberId,
      buyerUserId: receipt.buyerUserId, ancestorMemberIds: [] });
    const noBinding = (await call("getMyReferralInfo")).data;
    assert.strictEqual(noBinding.receiptReferralStatus, "RECEIVED_UNBOUND");
    assert.strictEqual(noBinding.referrer, null);
    assert.strictEqual((await call("acceptInvite", { inviteCode: "PARENT12" })).code, "INVITE_WINDOW_CLOSED");
    state.v3ReferralCandidates.push({ ...formal, _id: "V3_CANDIDATE:V3_MEMBER:outsider",
      memberId: receipt.buyerMemberId, referrerMemberId: "V3_MEMBER:p", createdAt: now, updatedAt: now });
    const before = structuredClone(state);
    assert.strictEqual((await call("getMyReferralInfo")).data.receiptReferralStatus, "RECEIPT_REVIEW_REQUIRED");
    assert.strictEqual((await call("acceptInvite", { inviteCode: "PARENT12" })).code, "REFERRAL_RECEIPT_REVIEW_REQUIRED");
    assert.deepStrictEqual(state, before);
  } finally {
    variables.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
