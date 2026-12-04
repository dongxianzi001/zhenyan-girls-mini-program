// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { isFormalOrderRuntime, matchesFundDomain } = require("./v3-formal-order-runtime");
const { validFormalPaymentEvidence } = require("./v3-formal-payment");
const { monthStart } = require("./v3-manual-grant");
const { receiptMonth, followingMonth } = require("./v3-receipt-month-fence");
const { isKnownPackageOrder, isConfiguredPackageOrder } = require("./v3-known-package");
const { isValidReceiptEvidence } = require("./v3-receipt-due");
const { verifyMonthlyPromotionSources } = require("./v3-monthly-promotion-sources");
const { buildMonthlyMemberSnapshot } = require("./v3-monthly-member-snapshot");
const { planMonthlyPromotions } = require("./v3-monthly-promotion-plan");
const { createHash } = require("crypto");
const PAGE_SIZE = 100;
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
function fail(code) { throw Object.assign(new Error(code), { code }); }

async function find(db, collection, id) {
  const result = await db.collection(collection).where({ _id: id }).limit(1).get();
  return result.data[0] || null;
}
async function scanV3(db, collection) {
  const rows = []; let after = "";
  for (;;) {
    const filter = { domain: "V3" };
    if (after) filter._id = db.command.gt(after);
    const page = await db.collection(collection).where(filter).orderBy("_id", "asc").limit(PAGE_SIZE).get();
    if (!Array.isArray(page.data)) fail("V3_MONTH_SCAN_INVALID");
    for (const row of page.data) {
      if (!row || typeof row._id !== "string" || !row._id || row._id <= after) fail("V3_MONTH_SCAN_INVALID");
      rows.push(row); after = row._id;
    }
    if (page.data.length < PAGE_SIZE) return rows;
  }
}

// Read-only internal preview. This is not permission to apply the result.
// The caller must verify the deployed receipt writers are fenced, that old
// invocations have drained, and that all earlier months completed in order.
async function previewMonthlyPromotions({ db, effectiveMonth, now = new Date(), runtimeContext = {}, formal = false }) {
  if (formal ? !isFormalOrderRuntime(process.env, runtimeContext) : !isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const cutoff = monthStart(effectiveMonth);
  if (!date(now) || now < cutoff) fail("V3_MONTH_NOT_DUE");
  const control = formal ? await find(db, "v3MonthlyPromotionControl", "V3_PROMOTION_CONTROL") : null;
  if (formal && (!matchesFundDomain(control, true) || control.domain !== "V3" || !date(control.businessStartAt)
    || control.businessStartAt > cutoff || control.receiptWritersFenced !== true
    || control.approvalWritersFenced !== true || control.previousInstancesDrained !== true)) fail("V3_MONTH_CONTROL_NOT_READY");
  const [members, identities, relations, gradeEvents, allEvents, allFences] = await Promise.all([
    scanV3(db, "v3EconomicMembers"), scanV3(db, "v3InitialMemberIdentities"), scanV3(db, "v3ReferralRelations"),
    scanV3(db, "v3GradeEvents"), scanV3(db, "v3EconomicEvents"), scanV3(db, "v3ReceiptMonths")
  ]);
  const eventMap = new Map(allEvents.map((event) => [event._id, event]));
  if (formal && [...members, ...identities, ...relations].some((row) => !matchesFundDomain(row, true))) {
    fail("V3_MONTH_FORMAL_IDENTITY_INVALID");
  }
  if (gradeEvents.some((row) => !matchesFundDomain(row, formal))) fail("V3_MONTH_FORMAL_GRADE_INVALID");
  const events = allEvents.filter((event) => {
    if (!date(event.receivedAt)) fail("V3_MONTH_EVENT_INVALID");
    return event.receivedAt < cutoff;
  });
  const counts = new Map();
  for (const event of events) {
    if (!matchesFundDomain(event, formal) || (formal && event.receivedAt < control.businessStartAt)) fail("V3_MONTH_EVENT_INVALID");
    const month = receiptMonth(event.receivedAt);
    counts.set(month, (counts.get(month) || 0) + 1);
  }
  const months = new Set(counts.keys());
  for (const fence of allFences) {
    if (typeof fence.month !== "string") fail("V3_MONTH_RECEIPTS_NOT_FENCED");
    monthStart(fence.month);
    if (fence.month < effectiveMonth) months.add(fence.month);
  }
  months.add(receiptMonth(new Date(cutoff.getTime() - 1)));
  const fences = [];
  for (const month of months) {
    const fence = await find(db, "v3ReceiptMonths", `V3_RECEIPT_MONTH:${month}`);
    if (!matchesFundDomain(fence, formal) || fence.domain !== "V3" || fence.month !== month || fence.status !== "CLOSED"
      || !Number.isSafeInteger(fence.revision) || fence.revision < 0 || !date(fence.closedAt)
      || fence.closedAt < monthStart(followingMonth(month)) || (formal && fence.closedAt > now)) fail("V3_MONTH_RECEIPTS_NOT_FENCED");
    if (fence.revision !== (counts.get(month) || 0)) fail("V3_MONTH_RECEIPT_COUNT_MISMATCH");
    fences.push([month, fence.revision, fence.closedAt.toISOString()]);
  }
  const tasks = []; const lifetimeSources = []; const contributions = []; const directQualifications = [];
  const orderEvidence = [];
  const qualifiedBuyers = new Set();
  for (const event of events) {
    const order = await find(db, "orders", event.orderId);
    if (!matchesFundDomain(order, formal) || order.economicDomain !== "V3" || order.status !== "RECEIVED" || order.businessBaseline !== event.baseline
      || order.buyerMemberId !== event.buyerMemberId || order.buyerUserId !== event.buyerUserId
      || order.goodsAmountFen !== event.amountFen || order.payAmountFen !== event.amountFen || order.freightFen !== 0
      || !order.paymentReview || order.paymentReview.status !== "CONFIRMED" || !date(order.paidAt) || !date(order.shippedAt)
      || order.paidAt > order.shippedAt || !date(order.receivedAt)
      || !isValidReceiptEvidence({ order, event })
      || !order.performanceConfigSnapshot || !event.performanceConfigSnapshot
      || ["agentUpgradeEligible", "directRecruitEligible", "teamPerformanceEligible"].some((key) => order.performanceConfigSnapshot[key] !== event.performanceConfigSnapshot[key])
      || order.receivedAt.getTime() !== event.receivedAt.getTime()
      || (!isKnownPackageOrder(order, event) && !isConfiguredPackageOrder(order, event))) fail("V3_MONTH_ORDER_INVALID");
    const payment = formal ? await find(db, "v3FormalPaymentEvidence", `V3_FORMAL_PAYMENT:${order._id}`) : null;
    if (formal && (!validFormalPaymentEvidence(order, payment) || payment.confirmedAt > order.shippedAt)) fail("V3_MONTH_ORDER_INVALID");
    orderEvidence.push([order._id, order.buyerMemberId, order.buyerUserId, order.paidAt.toISOString(), order.shippedAt.toISOString(),
      order.receivedAt.toISOString(), order.goodsAmountFen, order.payAmountFen, order.packageCode,
      order.items.map((item) => [item.productType, item.priceFen, item.quantity, item.subtotalFen]),
      [order.performanceConfigSnapshot.agentUpgradeEligible, order.performanceConfigSnapshot.directRecruitEligible, order.performanceConfigSnapshot.teamPerformanceEligible],
      ...(order.packagePolicyVersion === "V3_CONFIGURED_PACKAGE_1"
        ? [order.packagePolicyVersion, order.rewardConfigSnapshot.directEligible, order.items.map((item) => item.productId)] : []),
      ...(formal ? [payment._id, payment.reviewVersion, payment.transactionHash, payment.confirmedAt.toISOString(), payment.confirmedBy] : [])]);
    for (const kind of ["LIFETIME", "DIRECT_RECRUIT"]) {
      const task = await find(db, "v3EconomicTasks", `V3_TASK:${kind}:${event._id}`);
      if (!matchesFundDomain(task, formal)) fail("V3_MONTH_TASK_INCOMPLETE");
      tasks.push(task);
    }
    const sourceId = `V3_L:${event._id}`;
    const source = await find(db, "v3LifetimePerformanceSources", sourceId);
    if (!matchesFundDomain(source, formal)) fail("V3_MONTH_L_SOURCE_INVALID");
    lifetimeSources.push(source);
    if (!Array.isArray(event.ancestorMemberIds)) fail("V3_MONTH_EVENT_INVALID");
    for (const ancestor of event.performanceConfigSnapshot.agentUpgradeEligible ? event.ancestorMemberIds : []) {
      const contribution = await find(db, "v3LifetimeContributions", `${sourceId}:${ancestor}`);
      if (!matchesFundDomain(contribution, formal)) fail("V3_MONTH_L_CONTRIBUTION_INVALID");
      contributions.push(contribution);
    }
    if (event.performanceConfigSnapshot.directRecruitEligible && event.ancestorMemberIds.length) qualifiedBuyers.add(event.buyerMemberId);
  }
  for (const buyer of qualifiedBuyers) {
    const qualification = await find(db, "v3DirectRecruitQualifications", `V3_RECRUIT:${buyer}`);
    if (!matchesFundDomain(qualification, formal)) fail("V3_MONTH_RECRUIT_INVALID");
    directQualifications.push(qualification);
  }
  const sourceSummary = verifyMonthlyPromotionSources({ effectiveMonth, events, tasks, lifetimeSources, contributions, directQualifications });
  const relationEvents = [];
  for (const relation of relations) {
    const event = eventMap.get(`ORDER_RECEIVED:${relation.sourceOrderId}`);
    if (!matchesFundDomain(event, formal)) fail("V3_MONTH_RELATION_INVALID");
    relationEvents.push(event);
  }
  const snapshot = buildMonthlyMemberSnapshot({ effectiveMonth, identities, members, relations, relationEvents, gradeEvents });
  const plan = planMonthlyPromotions({ effectiveMonth, members: snapshot.members, gradeProofs: snapshot.gradeProofs,
    contributions, directQualifications });
  const digestInput = [formal ? "V3_FORMAL_PROMOTION_SNAPSHOT_1" : "V3_PROMOTION_SNAPSHOT_1",
    ...(formal ? [control.businessStartAt.toISOString()] : []), effectiveMonth, fences.sort((a, b) => a[0].localeCompare(b[0])),
    snapshot.members.map((m) => [m.memberId, m.parentId, m.level]),
    snapshot.gradeProofs.map((p) => [p.memberId, p.qualificationLevel, p.source, p.effectiveAt.toISOString()]),
    events.map((e) => [e._id, e.buyerMemberId, e.buyerUserId, e.receivedAt.toISOString(), e.amountFen, e.packageCode, e.ancestorMemberIds]),
    orderEvidence,
    directQualifications.map((q) => [q._id, q.eventId, q.memberId, q.referrerMemberId, q.receivedAt.toISOString()])];
  const snapshotDigest = createHash("sha256").update(JSON.stringify(digestInput), "utf8").digest("hex");
  return { ...(formal ? { domain: "V3", fundDomain: "FORMAL", isTestData: false } : {}),
    effectiveMonth, effectiveAt: cutoff, snapshotDigest, sourceSummary, memberCount: snapshot.members.length, promotions: plan.promotions };
}

module.exports = { previewMonthlyPromotions, scanV3, PAGE_SIZE };
