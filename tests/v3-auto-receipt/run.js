const assert = require("assert");
const Module = require("node:module");
const { createHash } = require("node:crypto");
const { autoReceiveV3Order } = require("../../cloudfunctions/shared/v3-auto-receipt");
const { isValidReceiptEvidence } = require("../../cloudfunctions/shared/v3-receipt-due");
const { closeFormalReceiptWeek } = require("../../cloudfunctions/shared/v3-formal-receipt-fence");
const { runV3EconomicWorker } = require("../../cloudfunctions/shared/v3-economic-worker");
const { database } = require("../v3-weekly-source-scan/run");
const shipped = new Date("2026-10-01T00:00:00Z");
const due = new Date("2026-10-08T00:00:00Z");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
function initial() {
  return { orders: [{ _id: "o", economicDomain: "V3", businessBaseline: "V3-BUSINESS-BASELINE-20261031-REV2", buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", status: "SHIPPED", shippedAt: shipped, paidAt: shipped, paymentReview: { status: "CONFIRMED" }, goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0, packageCode: "MASK", rewardConfigSnapshot: { directEligible: true }, performanceConfigSnapshot: { agentUpgradeEligible: true, teamPerformanceEligible: true, directRecruitEligible: false }, items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }] }],
    v3EconomicMembers: ["a", "b"].map((id) => ({ _id: `V3_MEMBER:${id}`, userId: id, domain: "V3" })),
    v3InitialMemberIdentities: ["a", "b"].map((id) => ({ _id: `INITIAL_MEMBER:${id}`, memberId: `V3_MEMBER:${id}`, userId: id, domain: "V3", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: shipped, effectiveAt: shipped })),
    v3ReferralCandidates: [{ _id: "V3_CANDIDATE:V3_MEMBER:b", domain: "V3", memberId: "V3_MEMBER:b", referrerMemberId: "V3_MEMBER:a", createdAt: shipped, updatedAt: shipped }], v3ReferralRelations: [], v3EconomicEvents: [], v3EconomicTasks: [], v3ReceiptMonths: [], v3ReceiptWeeks: [] };
}
function memory(seed, failEvent = false) {
  let state = structuredClone(seed);
  return { serverDate: () => due, data: () => structuredClone(state), async runTransaction(fn) {
    const copy = structuredClone(state);
    const tx = { collection(name) { return {
      where: (query) => ({ limit: () => ({ get: async () => ({ data: (copy[name] || []).filter((row) => row._id === query._id) }) }) }),
      doc: (id) => ({ update: async ({ data }) => Object.assign(copy[name].find((row) => row._id === id), data) }),
      add: async ({ data }) => { if ((failEvent === true && name === "v3EconomicEvents") || failEvent === name) throw new Error("event write failed"); copy[name].push(data); }
    }; } };
    const result = await fn(tx); state = copy; return { result };
  } };
}
async function main() {
  const early = initial(); early.orders[0].openid = "buyer-openid";
  const earlyDb = memory(early); const earlyAt = new Date(shipped.getTime() + 3600000);
  await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: earlyDb, orderId: "o", now: earlyAt, actor: { type: "MEMBER", id: "other" } }), { code: "V3_RECEIPT_FORBIDDEN" });
  assert.strictEqual((await autoReceiveV3Order({ runtimeContext: context, db: earlyDb, orderId: "o", now: earlyAt, actor: { type: "MEMBER", id: "buyer-openid" } })).received, true);
  assert.strictEqual(earlyDb.data().orders[0].receiptTrigger, "MEMBER");
  assert.strictEqual(earlyDb.data().v3EconomicEvents[0].receiptTrigger, "MEMBER");
  const earlyOrder = earlyDb.data().orders[0], earlyEvent = earlyDb.data().v3EconomicEvents[0];
  assert.strictEqual(isValidReceiptEvidence({ order: earlyOrder, event: earlyEvent }), true);
  assert.strictEqual(isValidReceiptEvidence({ order: earlyOrder, event: { ...earlyEvent, receiptTrigger: "INTERNAL_TASK" } }), false);
  assert.strictEqual(isValidReceiptEvidence({ order: { ...earlyOrder, receiptTrigger: "INTERNAL_TASK" }, event: earlyEvent }), false);
  assert.strictEqual(isValidReceiptEvidence({ order: earlyOrder, event: { ...earlyEvent, receivedAt: new Date(earlyAt.getTime() + 1) } }), false);
  assert.strictEqual((await autoReceiveV3Order({ runtimeContext: context, db: earlyDb, orderId: "o", now: due })).reason, "ALREADY_RECEIVED");
  assert.strictEqual(earlyDb.data().v3EconomicEvents.length, 1);
  const db = memory(initial());
  await assert.rejects(autoReceiveV3Order({ db, orderId: "o", now: due }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  assert.strictEqual((await autoReceiveV3Order({ runtimeContext: context, db, orderId: "o", now: new Date(due.getTime() - 1) })).reason, "NOT_DUE");
  assert.strictEqual((await autoReceiveV3Order({ runtimeContext: context, db, orderId: "o", now: due })).received, true);
  const event = db.data().v3EconomicEvents[0];
  assert.strictEqual(event.amountFen, 45000);
  assert.deepStrictEqual(event.ancestorMemberIds, ["V3_MEMBER:a"]);
  assert.strictEqual(db.data().orders[0].status, "RECEIVED");
  assert.strictEqual((await autoReceiveV3Order({ runtimeContext: context, db, orderId: "o", now: due })).reason, "ALREADY_RECEIVED");
  assert.strictEqual(db.data().v3EconomicEvents.length, 1);
  assert.strictEqual(db.data().v3EconomicTasks.length, 5);
  assert.strictEqual(db.data().v3EconomicEvents[0].marketTaskRequired, true);
  const old = db.data(); delete old.v3EconomicEvents[0].marketTaskRequired; old.v3EconomicTasks = old.v3EconomicTasks.filter((task) => task.kind !== "MARKET_SIMULATION");
  assert.strictEqual((await autoReceiveV3Order({ runtimeContext: context, db: memory(old), orderId: "o", now: due })).reason, "ALREADY_RECEIVED");
  const broken = db.data(); broken.v3EconomicTasks = broken.v3EconomicTasks.filter((task) => task.kind !== "MARKET_SIMULATION");
  await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: memory(broken), orderId: "o", now: due }), { code: "V3_RECEIPT_INCONSISTENT" });
  assert.strictEqual(db.data().v3ReceiptMonths[0].status, "OPEN");
  assert.strictEqual(db.data().v3ReceiptWeeks[0].status, "OPEN");
  const corrupted = db.data(); corrupted.v3EconomicEvents[0].amountFen = 1;
  await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: memory(corrupted), orderId: "o", now: due }), { code: "V3_RECEIPT_INCONSISTENT" });
  for (const mutate of [
    (order) => { order.packageCode = "UNKNOWN"; },
    (order) => { order.performanceConfigSnapshot.agentUpgradeEligible = false; },
    (order) => { order.rewardConfigSnapshot.directEligible = false; },
    (order) => { order.performanceConfigSnapshot.directRecruitEligible = true; }
  ]) {
    const seed = initial(); mutate(seed.orders[0]); const invalidDb = memory(seed);
    await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: invalidDb, orderId: "o", now: due }), { code: "V3_RECEIPT_PACKAGE_INVALID" });
    const unchanged = invalidDb.data();
    assert.strictEqual(unchanged.orders[0].status, "SHIPPED");
    assert.strictEqual(unchanged.v3ReferralRelations.length, 0);
    assert.strictEqual(unchanged.v3EconomicEvents.length, 0);
    assert.strictEqual(unchanged.v3EconomicTasks.length, 0);
    assert.strictEqual(unchanged.v3ReceiptMonths.length, 0);
  }
  const custom = initial();
  Object.assign(custom.orders[0], { packageCode: "CUSTOM", packagePolicyVersion: "V3_CONFIGURED_PACKAGE_1" });
  Object.assign(custom.orders[0].items[0], { productId: "custom", rewardConfigSnapshot: { directEligible: true },
    performanceConfigSnapshot: { agentUpgradeEligible: true, teamPerformanceEligible: false, directRecruitEligible: false } });
  const badCustomDb = memory(custom);
  await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: badCustomDb, orderId: "o", now: due }), { code: "V3_RECEIPT_PACKAGE_INVALID" });
  assert.strictEqual(badCustomDb.data().orders[0].status, "SHIPPED");
  assert.strictEqual(badCustomDb.data().v3EconomicEvents.length, 0);
  const bad = initial(); bad.orders[0].paymentReview.status = "PENDING";
  await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: memory(bad), orderId: "o", now: due }), { code: "V3_RECEIPT_PAYMENT_INVALID" });
  const closed = initial(); closed.v3ReceiptMonths.push({ _id: "V3_RECEIPT_MONTH:2026-10", domain: "V3", month: "2026-10", status: "CLOSED", revision: 0 });
  const closedDb = memory(closed);
  await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: closedDb, orderId: "o", now: due }), { code: "V3_RECEIPT_MONTH_CLOSED" });
  assert.strictEqual(closedDb.data().orders[0].status, "SHIPPED");
  assert.strictEqual(closedDb.data().v3EconomicEvents.length, 0);
  const weekClosed = initial(); weekClosed.v3ReceiptWeeks.push({ _id: "V3_RECEIPT_WEEK:2026-10-14", domain: "V3", week: "2026-10-14", status: "CLOSED", revision: 0, boundaryCount: 0 });
  const weekClosedDb = memory(weekClosed);
  await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: weekClosedDb, orderId: "o", now: due }), { code: "V3_RECEIPT_WEEK_CLOSED" });
  assert.strictEqual(weekClosedDb.data().orders[0].status, "SHIPPED");
  assert.strictEqual(weekClosedDb.data().v3ReceiptMonths.length, 0);
  const exactDb = memory(initial());
  assert.strictEqual((await autoReceiveV3Order({ runtimeContext: context, db: exactDb, orderId: "o", now: new Date("2026-10-27T14:00:00.000Z") })).received, true);
  assert.deepStrictEqual(exactDb.data().v3ReceiptWeeks.map((row) => row.week), ["2026-10-28"]);
  const legacy = initial(); legacy.orders[0].economicDomain = "V2";
  await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: memory(legacy), orderId: "o", now: due }), { code: "V3_RECEIPT_ORDER_INVALID" });
  const failure = memory(initial(), true);
  await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: failure, orderId: "o", now: due }), /event write failed/);
  assert.strictEqual(failure.data().orders[0].status, "SHIPPED");
  assert.strictEqual(failure.data().v3ReferralRelations.length, 0);
  const taskFailure = memory(initial(), "v3EconomicTasks");
  await assert.rejects(autoReceiveV3Order({ runtimeContext: context, db: taskFailure, orderId: "o", now: due }), /event write failed/);
  assert.strictEqual(taskFailure.data().orders[0].status, "SHIPPED");
  assert.strictEqual(taskFailure.data().v3EconomicEvents.length, 0);
  assert.strictEqual(taskFailure.data().v3EconomicTasks.length, 0);
  assert.strictEqual(taskFailure.data().v3ReceiptMonths.length, 0);
  assert.strictEqual(taskFailure.data().v3ReceiptWeeks.length, 0);
  console.log("V3 auto receipt transaction tests passed");
}
async function testReceiptPagination() {
  const state = initial();
  const template = state.orders[0];
  const later = new Date(shipped.getTime() + 1);
  state.orders = Array.from({ length: 22 }, (_, index) => ({ ...structuredClone(template),
    _id: `page-${String(index).padStart(2, "0")}`, shippedAt: index === 21 ? later : shipped }));
  state.orders.push({ ...structuredClone(template), _id: "not-due", shippedAt: new Date(later.getTime() + 1) });
  state.orders[0].paymentReview = { status: "PENDING" };
  const db = database(state);
  const collection = db.collection;
  let orderScans = 0;
  db.collection = (name) => {
    if (name === "orders" && ++orderScans === 2) {
      // Another worker handled the previous page's failed order before the next scan.
      state.orders[0].status = "RECEIVED";
    }
    return collection(name);
  };
  const result = await runV3EconomicWorker({ db, runtimeContext: context, now: new Date(due.getTime() + 1) });
  assert.deepStrictEqual(result.receipts, { processed: 21, failed: 1 });
  assert.strictEqual(state.v3EconomicEvents.length, 21);
  assert.ok(state.orders.filter((row) => row._id !== "not-due").every((row) => row.status === "RECEIVED"));
  assert.strictEqual(state.orders.find((row) => row._id === "not-due").status, "SHIPPED");
  console.log("Auto receipt pagination keeps both remaining orders after the prior page changes");
}

async function testFormalReceipt() {
  const key = "V3_FORMAL_ORDER_RELEASE";
  const previous = [process.env.TCB_ENV, process.env.SCF_NAMESPACE, process.env[key]];
  const formalContext = { namespace: "cloud1-d0gg4j781065160fc" };
  const formalScope = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
  const state = initial();
  state.v3EconomicMembers = [];
  state.v3InitialMemberIdentities = [];
  state.users = [{ _id: "a", openid: "probe-parent", inviteCode: "PARENT12", status: "active" }];
  state.v3LifetimePerformanceSources = [];
  state.v3LifetimeContributions = [];
  state.v3DirectRecruitQualifications = [];
  state.v3FormalTeamSources = [];
  state.v3GradeEvents = [];
  state.v3MonthlyPromotionControl = [{ ...formalScope, _id: "V3_PROMOTION_CONTROL", firstMonth: "2026-11",
    businessStartAt: new Date("2026-10-01T01:00:00Z"), receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true }];
  const order = state.orders.pop();
  const normalizedNo = "FORMAL-FIXTURE-PAYMENT";
  const hash = createHash("sha256").update(normalizedNo).digest("hex");
  const proof = { ...formalScope, _id: "V3_FORMAL_PAYMENT:o", orderId: "o", status: "CONFIRMED", amountFen: 45000,
    reviewVersion: "a".repeat(64), confirmedBy: "fixture-admin", confirmedAt: shipped,
    transactionHash: hash, claimId: `PAYMENT_TX:${hash}` };
  Object.assign(order, { fundDomain: "FORMAL", isTestData: false, thirdPartyTransactionNoNormalized: normalizedNo,
    paymentReview: { status: "CONFIRMED", evidenceId: proof._id, reviewVersion: proof.reviewVersion, confirmedAt: shipped,
      confirmedBy: proof.confirmedBy } });
  state.v3FormalPaymentEvidence = [proof];
  state.v3WeeklySettlementControl = [{ ...formalScope, _id: "V3_WEEK_CONTROL", receiptWritersFenced: true, previousInstancesDrained: true,
    fenceStartedAt: new Date("2026-10-01T00:00:00Z"), firstFormalDirectWeek: "2026-10-07" }];
  state.orders.push({ ...initial().orders[0], _id: "legacy-test" });
  const db = database(state);
  let serverTime = shipped;
  db.serverDate = () => serverTime;
  let caller = "probe-buyer";
  const wx = { init() {}, database: () => db, getWXContext: () => ({ OPENID: caller }) };
  const requireOriginal = Module.prototype.require;
  const orderApiPath = require.resolve("../../cloudfunctions/orderApi/index.js");
  let referralApi, userApi, orderApi;
  try {
    Module.prototype.require = function (name) { return name === "wx-server-sdk" ? wx : requireOriginal.apply(this, arguments); };
    referralApi = require("../../cloudfunctions/referralApi/index.js");
    userApi = require("../../cloudfunctions/userApi/index.js");
    orderApi = require(orderApiPath);
  } finally { Module.prototype.require = requireOriginal; }
  const args = { db, runtimeContext: formalContext, orderId: "o", formal: true, now: due };
  try {
    delete process.env.SCF_NAMESPACE;
    process.env.TCB_ENV = formalContext.namespace;
    delete process.env[key];
    await assert.rejects(autoReceiveV3Order(args), { code: "TEST_ENVIRONMENT_REQUIRED" });
    const invite = { action: "acceptInvite", inviteCode: "PARENT12", openid: "probe-parent", formal: true };
    assert.strictEqual((await referralApi.main(invite, formalContext)).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env[key] = "enabled";
    caller = "probe-parent";
    const parent = (await userApi.main({ action: "ensureUser" }, formalContext)).data.user;
    assert.strictEqual(parent.inviteCode, "PARENT12");
    assert.strictEqual((await userApi.main({ action: "ensureV3Member" }, formalContext)).data.created, true);
    caller = "probe-buyer";
    assert.strictEqual(state.users.length, 1);
    const registered = await userApi.main({ action: "ensureUser", openid: "probe-parent" }, formalContext);
    assert.strictEqual(registered.success, true, registered.code);
    const buyer = registered.data.user;
    assert.match(buyer.inviteCode, /^[A-Z0-9]{8,12}$/);
    assert.notStrictEqual(buyer.inviteCode, parent.inviteCode);
    const identity = await userApi.main({ action: "ensureV3Member" }, formalContext);
    assert.strictEqual(identity.data.created, true);
    const buyerMemberId = identity.data.member._id;
    assert.strictEqual((await userApi.main({ action: "ensureV3Member" }, formalContext)).data.created, false);
    const [oldCandidate] = state.v3ReferralCandidates;
    Object.assign(oldCandidate, { _id: `V3_CANDIDATE:${buyerMemberId}`, memberId: buyerMemberId });
    assert.strictEqual((await referralApi.main(invite, formalContext)).code, "V3_REFERRAL_CANDIDATE_INVALID");
    state.v3ReferralCandidates.length = 0;
    assert.strictEqual((await referralApi.main({ action: "getMyReferralInfo" }, formalContext)).data.canAcceptInvite, true);
    assert.strictEqual((await referralApi.main(invite, formalContext)).success, true);
    assert.strictEqual(state.v3ReferralCandidates[0].fundDomain, "FORMAL");
    assert.strictEqual(state.v3ReferralCandidates[0].memberId, buyerMemberId);
    assert.strictEqual(state.v3ReferralRelations.length, 0);
    assert.strictEqual((await referralApi.main({ action: "getMyReferralInfo" }, formalContext)).data.candidate.referrerUserId, "a");
    caller = "probe-parent";
    const beforeReceipt = (await referralApi.main({ action: "listMyV3Team", scope: "overview" }, formalContext)).data;
    assert.deepStrictEqual([beforeReceipt.teamTotal, beforeReceipt.directCount, beforeReceipt.indirectCount], [0, 0, 0]);
    caller = "probe-buyer";
    serverTime = due;
    state.orders.unshift({ ...order, openid: caller, buyerMemberId, buyerUserId: buyer._id });
    assert.strictEqual((await runV3EconomicWorker({ ...args, now: new Date(due.getTime() - 1) })).receipts.processed, 0);
    assert.strictEqual(state.v3EconomicEvents.length, 0);
    state.v3FormalPaymentEvidence[0].transactionHash = "invalid";
    await assert.rejects(autoReceiveV3Order(args), { code: "V3_RECEIPT_PAYMENT_INVALID" });
    state.v3FormalPaymentEvidence[0].transactionHash = hash;
    state.v3ReferralCandidates[0].isTestData = true;
    await assert.rejects(autoReceiveV3Order(args), { code: "V3_REFERRAL_CANDIDATE_INVALID" });
    assert.strictEqual(state.v3EconomicEvents.length, 0);
    state.v3ReferralCandidates[0].isTestData = false;
    const [weekControl] = state.v3WeeklySettlementControl;
    const firstWeek = weekControl.firstFormalDirectWeek;
    weekControl.firstFormalDirectWeek = "2026-10-21";
    await assert.rejects(autoReceiveV3Order(args), { code: "V3_FORMAL_DIRECT_WEEK_NOT_FENCED" });
    assert.strictEqual(state.orders[0].status, "SHIPPED");
    assert.strictEqual(state.v3EconomicEvents.length, 0);
    assert.strictEqual(state.v3ReceiptWeeks.length, 0);
    weekControl.firstFormalDirectWeek = firstWeek;
    const memberReceiptAt = new Date(due.getTime() - 1);
    serverTime = memberReceiptAt;
    const receiptRequest = { action: "confirmReceipt", orderId: "o" };
    caller = "probe-parent";
    assert.strictEqual((await orderApi.main(receiptRequest, formalContext)).code, "ORDER_FORBIDDEN");
    assert.strictEqual(state.v3ReferralRelations.length, 0);
    caller = "probe-buyer";
    try {
      Module.prototype.require = function (name) {
        if (name === "./_shared/v3-auto-receipt" && this.filename === orderApiPath) {
          return { autoReceiveV3Order: (input) => autoReceiveV3Order({ ...input, now: memberReceiptAt }) };
        }
        return requireOriginal.apply(this, arguments);
      };
      const confirmation = await orderApi.main(receiptRequest, formalContext);
      assert.strictEqual(confirmation.success, true, confirmation.code);
      assert.strictEqual(confirmation.data.order.status, "RECEIVED");
      assert.strictEqual((await orderApi.main(receiptRequest, formalContext)).success, true);
    } finally {
      Module.prototype.require = requireOriginal;
    }
    const firstRun = await runV3EconomicWorker(args);
    assert.strictEqual(firstRun.receipts.processed, 0);
    assert.deepStrictEqual(firstRun.tasks, { processed: 3, failed: 0 });
    assert.strictEqual(state.orders[1].status, "SHIPPED");
    assert.strictEqual(state.v3EconomicEvents[0].receiptTrigger, "MEMBER");
    assert.strictEqual(state.v3EconomicEvents[0].fundDomain, "FORMAL");
    assert.strictEqual(state.v3ReferralRelations[0].fundDomain, "FORMAL");
    assert.strictEqual((await referralApi.main(invite, formalContext)).code, "REFERRAL_ALREADY_BOUND");
    caller = "probe-parent";
    const team = await referralApi.main({ action: "listMyV3Team", scope: "overview" }, formalContext);
    assert.strictEqual(team.success, true, team.code);
    assert.deepStrictEqual([team.data.teamTotal, team.data.directCount, team.data.indirectCount], [1, 1, 0]);
    assert.deepStrictEqual(team.data.list.map((row) => row._id), [buyer._id]);
    assert.strictEqual(team.data.inviteCode, parent.inviteCode);
    const detail = await referralApi.main({ action: "getMyV3TeamMember", targetUserId: buyer._id, scope: "direct" }, formalContext);
    assert.deepStrictEqual([detail.data.member.identityLevel, detail.data.member.boundAt], ["MEMBER", memberReceiptAt]);
    serverTime = due;
    caller = "probe-buyer";
    assert.deepStrictEqual(state.v3EconomicEvents[0].ancestorMemberIds, ["V3_MEMBER:a"]);
    assert.strictEqual((await autoReceiveV3Order(args)).reason, "ALREADY_RECEIVED");
    assert.strictEqual(state.v3EconomicEvents.length, 1);
    assert.strictEqual(state.v3ReceiptWeeks[0].revision, 1);
    assert.strictEqual(state.v3EconomicMembers[0].lifetimePerformanceFen, 45000);
    assert.strictEqual(state.v3LifetimeContributions[0].fundDomain, "FORMAL");
    assert.strictEqual(state.v3DirectRecruitQualifications.length, 0);
    function addPrincipal(id) {
      const actualNo = `FORMAL-FIXTURE-${id.toUpperCase()}`;
      const hash = createHash("sha256").update(actualNo).digest("hex");
      state.orders.push({ ...state.orders[0], _id: id, status: "SHIPPED", thirdPartyTransactionNoNormalized: actualNo,
        paymentReview: { ...state.orders[0].paymentReview, evidenceId: `V3_FORMAL_PAYMENT:${id}` },
        packageCode: "PRINCIPAL", goodsAmountFen: 995000, payAmountFen: 995000,
        items: [{ productType: "PACKAGE", priceFen: 995000, quantity: 1, subtotalFen: 995000 }],
        performanceConfigSnapshot: { ...state.orders[0].performanceConfigSnapshot, directRecruitEligible: true } });
      state.v3FormalPaymentEvidence.push({ ...proof, _id: `V3_FORMAL_PAYMENT:${id}`, orderId: id, amountFen: 995000,
        transactionHash: hash, claimId: `PAYMENT_TX:${hash}` });
    }
    addPrincipal("principal");
    assert.strictEqual((await autoReceiveV3Order({ ...args, orderId: "principal" })).received, true);
    const principal = state.v3FormalPaymentEvidence.find((row) => row.orderId === "principal");
    principal.isTestData = true;
    const rejectedGrowth = await runV3EconomicWorker(args);
    assert.strictEqual(rejectedGrowth.tasks.failed, 3);
    assert.strictEqual(state.v3EconomicMembers[0].lifetimePerformanceFen, 45000);
    assert.strictEqual(state.v3DirectRecruitQualifications.length, 0);
    state.v3FormalPaymentEvidence.find((row) => row.orderId === "principal").isTestData = false;
    assert.strictEqual((await runV3EconomicWorker(args)).tasks.processed, 3);
    assert.strictEqual(state.v3EconomicMembers[0].lifetimePerformanceFen, 1040000);
    assert.strictEqual(state.v3DirectRecruitQualifications[0].fundDomain, "FORMAL");
    addPrincipal("principal-second");
    assert.strictEqual((await runV3EconomicWorker(args)).tasks.processed, 3);
    assert.strictEqual((await runV3EconomicWorker(args)).tasks.processed, 0);
    assert.strictEqual(state.v3DirectRecruitQualifications.length, 1);
    assert.strictEqual(state.v3DirectRecruitQualifications[0].eventId, "ORDER_RECEIVED:principal");
    assert.strictEqual(state.v3EconomicMembers[0].lifetimePerformanceFen, 2035000);
    assert.strictEqual(state.v3LifetimeContributions.length, 3);
    assert.strictEqual(state.v3FormalTeamSources.length, 3);
    assert.deepStrictEqual(state.v3FormalTeamSources[0].recipients, []);
    const close = { db, week: "2026-10-14", runtimeContext: formalContext, now: new Date("2026-10-13T14:00:00.001Z"),
      expectedRevision: 3, expectedFenceStartedAt: weekControl.fenceStartedAt.getTime() };
    await assert.rejects(closeFormalReceiptWeek({ ...close, now: new Date("2026-10-13T14:00:00Z") }),
      { code: "V3_RECEIPT_WEEK_NOT_ENDED" });
    assert.strictEqual((await closeFormalReceiptWeek(close)).closed, true);
    assert.strictEqual((await closeFormalReceiptWeek(close)).reason, "ALREADY_CLOSED");
    const late = { ...state.orders[0], _id: "late", status: "SHIPPED",
      paymentReview: { ...state.orders[0].paymentReview, evidenceId: "V3_FORMAL_PAYMENT:late" } };
    state.orders.push(late);
    state.v3FormalPaymentEvidence.push({ ...proof, _id: "V3_FORMAL_PAYMENT:late", orderId: "late" });
    await assert.rejects(autoReceiveV3Order({ ...args, orderId: "late" }), { code: "V3_FORMAL_RECEIPT_FENCE_CLOSED" });
    assert.strictEqual(state.orders.find((row) => row._id === "late").status, "SHIPPED");
    assert.strictEqual(state.v3ReceiptMonths[0].revision, 3);
    console.log("Formal registration, invitation, member confirmation, team detail, lifetime and close-fence rollback passed");
  } finally {
    ["TCB_ENV", "SCF_NAMESPACE", key].forEach((name, index) => {
      if (previous[index] === undefined) delete process.env[name];
      else process.env[name] = previous[index];
    });
  }
}
main().then(testReceiptPagination).then(testFormalReceipt).catch((error) => { console.error(error); process.exitCode = 1; });
