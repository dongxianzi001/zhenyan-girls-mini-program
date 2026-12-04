const assert = require("assert");
const { createHash } = require("node:crypto");
const { previewMonthlyPromotions } = require("../../cloudfunctions/shared/v3-monthly-promotion-preview");
const { stageMonthlyPromotionPlan } = require("../../cloudfunctions/shared/v3-monthly-promotion-stage");
const { approveV3ManualGrant } = require("../../cloudfunctions/shared/v3-manual-grant");
const { runMonthlyPromotion } = require("../../cloudfunctions/shared/v3-monthly-promotion-coordinator");
const { resolveV3GradesAt } = require("../../cloudfunctions/shared/v3-grade-history");
const before = new Date("2026-10-15T08:00:00Z");
const shipped = new Date("2026-10-08T08:00:00Z");
const cutoff = new Date("2026-10-31T16:00:00Z");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const ids = ["parent", "child1", "child2", "child3"];
const state = { v3EconomicMembers: ids.map((userId) => ({ _id: `V3_MEMBER:${userId}`, domain: "V3", userId, identityLevel: "MEMBER" })),
  v3InitialMemberIdentities: ids.map((userId) => ({ _id: `INITIAL_MEMBER:${userId}`, domain: "V3", userId, memberId: `V3_MEMBER:${userId}`,
    type: "INITIAL_MEMBER", level: "MEMBER", createdAt: before, effectiveAt: before })),
  v3ReferralRelations: [], v3GradeEvents: [], v3EconomicEvents: [], v3EconomicTasks: [], orders: [],
  v3ReceiptMonths: [{ _id: "V3_RECEIPT_MONTH:2026-10", domain: "V3", month: "2026-10", status: "CLOSED", revision: 3, closedAt: cutoff }],
  v3LifetimePerformanceSources: [], v3LifetimeContributions: [], v3DirectRecruitQualifications: [] };
for (const child of ids.slice(1)) {
  const memberId = `V3_MEMBER:${child}`; const parent = "V3_MEMBER:parent"; const eventId = `ORDER_RECEIVED:${child}`;
  const config = { agentUpgradeEligible: true, directRecruitEligible: true };
  state.v3EconomicEvents.push({ _id: eventId, domain: "V3", type: "ORDER_RECEIVED", orderId: child, buyerMemberId: memberId,
    buyerUserId: child, baseline: "V3-BUSINESS-BASELINE-20261031-REV2", receivedAt: before, amountFen: 3980000,
    ancestorMemberIds: [parent], packageCode: "PRINCIPAL", performanceConfigSnapshot: config });
  state.orders.push({ _id: child, economicDomain: "V3", status: "RECEIVED", businessBaseline: "V3-BUSINESS-BASELINE-20261031-REV2",
    buyerMemberId: memberId, buyerUserId: child, goodsAmountFen: 3980000, payAmountFen: 3980000, freightFen: 0,
    paymentReview: { status: "CONFIRMED" }, paidAt: shipped, shippedAt: shipped, receivedAt: before, packageCode: "PRINCIPAL", performanceConfigSnapshot: config,
    items: [{ productType: "PACKAGE", priceFen: 995000, quantity: 4, subtotalFen: 3980000 }] });
  state.v3ReferralRelations.push({ _id: `V3_RELATION:${memberId}`, domain: "V3", memberId, referrerMemberId: parent, sourceOrderId: child, boundAt: before });
  for (const kind of ["LIFETIME", "DIRECT_RECRUIT"]) state.v3EconomicTasks.push({ _id: `V3_TASK:${kind}:${eventId}`, domain: "V3", kind, eventId, status: "DONE" });
  state.v3LifetimePerformanceSources.push({ _id: `V3_L:${eventId}`, domain: "V3", eventId, amountFen: 3980000, ancestorMemberIds: [parent] });
  state.v3LifetimeContributions.push({ _id: `V3_L:${eventId}:${parent}`, domain: "V3", eventId, memberId: parent, amountFen: 3980000, receivedAt: before });
  state.v3DirectRecruitQualifications.push({ _id: `V3_RECRUIT:${memberId}`, domain: "V3", memberId, referrerMemberId: parent,
    eventId, orderId: child, packageCode: "PRINCIPAL", receivedAt: before });
}
function database(data) {
  return { command: { gt: (value) => ({ gt: value }) }, collection(name) {
    let filter = {}; let limit = 100;
    const q = { where(value) { filter = value; return q; }, orderBy() { return q; }, limit(value) { limit = value; return q; }, async get() {
      return { data: (data[name] || []).filter((row) => Object.entries(filter).every(([key, value]) => value && value.gt ? row[key] > value.gt : row[key] === value))
        .sort((a, b) => a._id < b._id ? -1 : a._id > b._id ? 1 : 0).slice(0, limit) };
    } }; return q;
  } };
}
async function main() {
  const { scanV3 } = require("../../cloudfunctions/shared/v3-monthly-promotion-preview");
  const many = Array.from({ length: 5011 }, (_, i) => ({ _id: String(i).padStart(5, "0"), domain: "V3" }));
  assert.deepEqual(await scanV3(database({ members: many.slice().reverse() }), "members"), many);
  const original = structuredClone(state);
  const args = { db: database(state), effectiveMonth: "2026-11", now: cutoff, runtimeContext: context };
  const result = await previewMonthlyPromotions(args);
  const larger = structuredClone(state);
  for (const { _id } of many) {
    const userId = "large-" + _id, memberId = "V3_MEMBER:" + userId;
    larger.v3EconomicMembers.push({ ...larger.v3EconomicMembers[0], _id: memberId, userId });
    larger.v3InitialMemberIdentities.push({ ...larger.v3InitialMemberIdentities[0], _id:"INITIAL_MEMBER:" + userId, userId, memberId });
  }
  const full = await previewMonthlyPromotions({ ...args, db: database(larger) });
  assert.equal(full.memberCount, many.length + state.v3EconomicMembers.length);
  assert.deepEqual(full.promotions, result.promotions);
  assert.strictEqual(result.sourceSummary.eventCount, 3);
  assert.match(result.snapshotDigest, /^[a-f0-9]{64}$/);
  assert.deepStrictEqual(result.promotions.map((p) => [p.memberId, p.fromLevel, p.toLevel]), [["V3_MEMBER:parent", "MEMBER", "DISTRICT"]]);
  assert.deepStrictEqual(state, original);
  state.orders[0].shippedAt = new Date(before.getTime() - 3600000);
  state.orders[0].receiptTrigger = "MEMBER";
  state.v3EconomicEvents[0].receiptTrigger = "MEMBER";
  const memberReceiptResult = await previewMonthlyPromotions(args);
  assert.strictEqual(memberReceiptResult.sourceSummary.eventCount, 3);
  assert.deepStrictEqual(memberReceiptResult.promotions.map((p) => [p.memberId, p.fromLevel, p.toLevel]), [["V3_MEMBER:parent", "MEMBER", "DISTRICT"]]);
  delete state.v3EconomicEvents[0].receiptTrigger;
  await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_ORDER_INVALID" });
  state.orders[0] = structuredClone(original.orders[0]);
  state.v3EconomicEvents[0] = structuredClone(original.v3EconomicEvents[0]);
  const configuredEvent = state.v3EconomicEvents[0];
  const configuredOrder = state.orders[0];
  const configuredPerformance = { agentUpgradeEligible: false, teamPerformanceEligible: true, directRecruitEligible: false };
  const configuredReward = { directEligible: false };
  configuredEvent.packageCode = configuredOrder.packageCode = "NEW_PACKAGE";
  configuredOrder.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
  configuredEvent.performanceConfigSnapshot = configuredOrder.performanceConfigSnapshot = { ...configuredPerformance };
  configuredEvent.rewardConfigSnapshot = configuredOrder.rewardConfigSnapshot = { ...configuredReward };
  Object.assign(configuredOrder.items[0], { productId: "new-product", performanceConfigSnapshot: { ...configuredPerformance }, rewardConfigSnapshot: { ...configuredReward } });
  state.v3LifetimePerformanceSources[0].eligible = false;
  state.v3LifetimeContributions = state.v3LifetimeContributions.filter((item) => item.eventId !== configuredEvent._id);
  state.v3DirectRecruitQualifications = state.v3DirectRecruitQualifications.filter((item) => item.memberId !== configuredEvent.buyerMemberId);
  const configuredResult = await previewMonthlyPromotions(args);
  assert.strictEqual(configuredResult.sourceSummary.contributionCount, 2);
  assert.strictEqual(configuredResult.sourceSummary.qualifiedDirectCount, 2);
  assert.deepStrictEqual(configuredResult.promotions, []);
  assert.notStrictEqual(configuredResult.snapshotDigest, result.snapshotDigest);
  configuredOrder.items[0].productId = "different-product";
  assert.notStrictEqual((await previewMonthlyPromotions(args)).snapshotDigest, configuredResult.snapshotDigest);
  configuredOrder.items[0].productId = "new-product";
  configuredOrder.items[0].performanceConfigSnapshot.agentUpgradeEligible = true;
  await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_ORDER_INVALID" });
  for (const key of ["v3EconomicEvents", "orders", "v3LifetimePerformanceSources", "v3LifetimeContributions", "v3DirectRecruitQualifications"]) state[key] = structuredClone(original[key]);
  const enabledEvent = state.v3EconomicEvents[0]; const enabledOrder = state.orders[0];
  const enabledPerformance = { agentUpgradeEligible: true, teamPerformanceEligible: true, directRecruitEligible: true };
  const enabledReward = { directEligible: true };
  enabledEvent.packageCode = enabledOrder.packageCode = "NEW_PACKAGE";
  enabledOrder.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
  enabledEvent.performanceConfigSnapshot = enabledOrder.performanceConfigSnapshot = { ...enabledPerformance };
  enabledEvent.rewardConfigSnapshot = enabledOrder.rewardConfigSnapshot = { ...enabledReward };
  Object.assign(enabledOrder.items[0], { productId: "new-product", performanceConfigSnapshot: { ...enabledPerformance }, rewardConfigSnapshot: { ...enabledReward } });
  state.v3LifetimePerformanceSources[0].eligible = true;
  state.v3DirectRecruitQualifications[0].packageCode = "NEW_PACKAGE";
  const enabledResult = await previewMonthlyPromotions(args);
  assert.strictEqual(enabledResult.sourceSummary.contributionCount, 3);
  assert.strictEqual(enabledResult.sourceSummary.qualifiedDirectCount, 3);
  assert.deepStrictEqual(enabledResult.promotions.map((p) => p.memberId), ["V3_MEMBER:parent"]);
  for (const key of ["v3EconomicEvents", "orders", "v3LifetimePerformanceSources", "v3LifetimeContributions", "v3DirectRecruitQualifications"]) state[key] = structuredClone(original[key]);
  state.v3EconomicMembers[0].identityLevel = "CITY";
  assert.strictEqual((await previewMonthlyPromotions(args)).snapshotDigest, result.snapshotDigest);
  state.v3EconomicMembers[0].identityLevel = "MEMBER";
  await assert.rejects(previewMonthlyPromotions({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(previewMonthlyPromotions({ ...args, now: before }), { code: "V3_MONTH_NOT_DUE" });
  state.v3ReceiptMonths[0].status = "OPEN";
  await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_RECEIPTS_NOT_FENCED" });
  state.v3ReceiptMonths[0].status = "CLOSED";
  state.v3ReceiptMonths[0].revision = 4;
  await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_RECEIPT_COUNT_MISMATCH" });
  state.v3ReceiptMonths[0].revision = 3;
  state.v3ReceiptMonths.push({ _id: "V3_RECEIPT_MONTH:2026-09", domain: "V3", month: "2026-09", status: "CLOSED", revision: 1, closedAt: before });
  await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_RECEIPT_COUNT_MISMATCH" });
  state.v3ReceiptMonths.pop();
  state.v3EconomicTasks[0].status = "PENDING";
  await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_TASK_INCOMPLETE" });
  state.v3EconomicTasks[0].status = "DONE";
  state.orders[0].paymentReview.status = "PENDING";
  await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_ORDER_INVALID" });
  state.orders[0].paymentReview.status = "CONFIRMED";
  state.orders[0].shippedAt = before;
  await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_ORDER_INVALID" });
  state.orders[0].shippedAt = shipped;
  state.v3LifetimeContributions.pop();
  await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_L_CONTRIBUTION_INVALID" });
  state.v3LifetimeContributions = original.v3LifetimeContributions;
  // Keyset pagination must not silently truncate a member list over one page.
  for (let i = 0; i < 110; i += 1) {
    const userId = `z${String(i).padStart(3, "0")}`;
    state.v3EconomicMembers.push({ _id: `V3_MEMBER:${userId}`, domain: "V3", userId });
    state.v3InitialMemberIdentities.push({ _id: `INITIAL_MEMBER:${userId}`, domain: "V3", userId, memberId: `V3_MEMBER:${userId}`,
      type: "INITIAL_MEMBER", level: "MEMBER", createdAt: before, effectiveAt: before });
  }
  assert.strictEqual((await previewMonthlyPromotions(args)).memberCount, 114);
  await verifyFormalPreview(original, result);
  console.log("V3 monthly promotion preview tests passed");
}

async function verifyFormalPreview(initial, testPreview) {
  const formal = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
  const snapshot = structuredClone(initial);
  for (const collection of ["orders", "v3ReceiptMonths", "v3EconomicEvents", "v3EconomicTasks", "v3LifetimePerformanceSources",
    "v3LifetimeContributions", "v3DirectRecruitQualifications", "v3EconomicMembers", "v3InitialMemberIdentities", "v3ReferralRelations"]) {
    snapshot[collection].forEach((row) => Object.assign(row, formal));
  }
  snapshot.v3MonthlyPromotionControl = [{ ...formal, _id: "V3_PROMOTION_CONTROL", businessStartAt: shipped, firstMonth: "2026-11",
    receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true }];
  snapshot.v3MonthlyPromotionRuns = [];
  snapshot.v3MonthlyPromotionItems = [];
  snapshot.v3ManualGradeGrants = [];
  snapshot.v3ManualGrantMonths = [];
  snapshot.v3FormalPaymentEvidence = snapshot.orders.map((order) => {
    order.thirdPartyTransactionNoNormalized = `FIXTURE-${order._id}`;
    const transactionHash = createHash("sha256").update(order.thirdPartyTransactionNoNormalized).digest("hex");
    const proof = { ...formal, _id: `V3_FORMAL_PAYMENT:${order._id}`, orderId: order._id, amountFen: order.payAmountFen,
      status: "CONFIRMED", transactionHash, claimId: `PAYMENT_TX:${transactionHash}`,
      confirmedAt: order.paidAt, confirmedBy: "fixture", reviewVersion: "a".repeat(64) };
    Object.assign(order.paymentReview, { evidenceId: proof._id, confirmedAt: proof.confirmedAt,
      confirmedBy: proof.confirmedBy, reviewVersion: proof.reviewVersion });
    return proof;
  });
  const { database: transactionalDb } = require("../v3-weekly-source-scan/run");
  const runtimeContext = { namespace: "cloud1-d0gg4j781065160fc" };
  const args = { formal: true, db: transactionalDb(snapshot), effectiveMonth: "2026-11", now: cutoff, runtimeContext };
  const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_ORDER_RELEASE", "V3_FORMAL_MONTHLY_RELEASE"];
  const previous = keys.map((key) => process.env[key]);
  try {
    delete process.env.SCF_NAMESPACE;
    delete process.env.V3_FORMAL_ORDER_RELEASE;
    process.env.TCB_ENV = runtimeContext.namespace;
    await assert.rejects(previewMonthlyPromotions(args), { code: "TEST_ENVIRONMENT_REQUIRED" });
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    delete snapshot.v3InitialMemberIdentities[0].fundDomain;
    await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_FORMAL_IDENTITY_INVALID" });
    snapshot.v3InitialMemberIdentities[0].fundDomain = "FORMAL";
    snapshot.v3FormalPaymentEvidence[0].isTestData = true;
    await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_ORDER_INVALID" });
    snapshot.v3FormalPaymentEvidence[0].isTestData = false;
    snapshot.v3LifetimeContributions[0].isTestData = true;
    await assert.rejects(previewMonthlyPromotions(args), { code: "V3_MONTH_L_CONTRIBUTION_INVALID" });
    snapshot.v3LifetimeContributions[0].isTestData = false;
    const preview = await previewMonthlyPromotions(args);
    assert.deepStrictEqual(preview.promotions, testPreview.promotions);
    assert.notStrictEqual(preview.snapshotDigest, testPreview.snapshotDigest);
    await assert.rejects(stageMonthlyPromotionPlan({ ...args, preview: testPreview }), { code: "V3_MONTH_PREVIEW_INVALID" });
    for (let i = 0; i < 2; i++) await stageMonthlyPromotionPlan({ ...args, preview });
    assert.strictEqual(snapshot.v3MonthlyPromotionItems[0].fundDomain, "FORMAL");
    assert.strictEqual(snapshot.v3MonthlyPromotionRuns[0].snapshotVerified, false);
    assert.strictEqual(snapshot.v3MonthlyPromotionItems.length, 1);
    assert.strictEqual(snapshot.v3EconomicMembers[0].identityLevel, "MEMBER");
    delete process.env.V3_FORMAL_MONTHLY_RELEASE;
    await assert.rejects(runMonthlyPromotion(args), { code: "TEST_ENVIRONMENT_REQUIRED" });
    process.env.V3_FORMAL_MONTHLY_RELEASE = "enabled";
    const grant = await approveV3ManualGrant({ ...args, now: before, userId: "child1", targetLevel: "CITY",
      effectiveMonth: "2026-11", operatorId: "fixture-admin" });
    assert.strictEqual(grant.grant.fundDomain, "FORMAL");
    assert.strictEqual(snapshot.v3EconomicMembers[1].identityLevel, "MEMBER");
    assert.strictEqual((await runMonthlyPromotion({ ...args, maxItems: 1 })).reason, "MORE_WORK");
    assert.strictEqual((await runMonthlyPromotion(args)).completed, true);
    assert.strictEqual((await runMonthlyPromotion(args)).reason, "ALREADY_COMPLETE");
    assert.deepStrictEqual(snapshot.v3GradeEvents.map((row) => [row.fundDomain, row.source, row.countsForCultivation]),
      [["FORMAL", "AUTO", true], ["FORMAL", "MANUAL", false]]);
    const grades = await resolveV3GradesAt({ ...args, at: cutoff, memberIds: ["V3_MEMBER:parent", "V3_MEMBER:child1"] });
    assert.deepStrictEqual(grades.map((row) => row.level), ["DISTRICT", "CITY"]);
    assert.strictEqual(snapshot.v3MonthlyPromotionControl[0].lastCompletedMonth, "2026-11");
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
