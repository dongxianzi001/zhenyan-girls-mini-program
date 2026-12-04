const assert = require("assert");
const Module = require("module");
const { createHash } = require("node:crypto");
const { validFormalPaymentEvidence } = require("../../cloudfunctions/shared/v3-formal-payment");
const TEST_ENV = "zhenyan-test-d2grtc0azb3718b06";
const FORMAL_ENV = "cloud1-d0gg4j781065160fc";

async function main() {
  let beforeTransaction = null;
  let rows = {
    orders: [{ _id: "order1", openid: "buyer", status: "PAYMENT_REVIEW", orderNo: "test", paymentReview: {} }],
    users: [{ _id: "buyer1", openid: "buyer", status: "active", participantStatus: "INACTIVE" }],
    referralCandidates: [{ _id: "candidate1", userId: "buyer1", referrerUserId: "parent1" }],
    referralRelations: [], adminAuditLogs: []
  };
  const collectionsUsed = [];
  const collection = (state, name) => {
    collectionsUsed.push(name);
    return {
      where: (query) => ({ limit: () => ({ get: async () => ({ data: structuredClone(state[name].filter((row) => Object.entries(query).every(([key, value]) => row[key] === value))) }) }) }),
      doc: (id) => ({ update: async ({ data }) => { Object.assign(state[name].find((row) => row._id === id), data); } }),
      add: async ({ data }) => { state[name].push(data); return { _id: "audit1" }; }
    };
  };
  const db = {
    command: { set: (value) => value }, serverDate: () => ({ offset: 0 }),
    collection: (name) => collection(rows, name),
    async runTransaction(fn) { if (beforeTransaction) { const hook = beforeTransaction; beforeTransaction = null; hook(); } const pending = structuredClone(rows); const result = await fn({ collection: (name) => collection(pending, name) }); rows = pending; return { result }; }
  };
  const cloud = { DYNAMIC_CURRENT_ENV: "mock", init() {}, database: () => db };
  let adminAllowed = true;
  const identity = { isAdmin: async () => ({ isAdmin: adminAllowed, identity: { uid: "admin" } }) };
  const originalRequire = Module.prototype.require;
  let api;
  try {
    Module.prototype.require = function (name) {
      if (name === "wx-server-sdk") return cloud;
      if (name === "./adminIdentity") return identity;
      return originalRequire.apply(this, arguments);
    };
    api = require("../../cloudfunctions/adminOrderApi/index");
  } finally { Module.prototype.require = originalRequire; }
  rows.users[0].participantStatus = "ACTIVE";
  const result = await api.main({ action: "confirmPayment", orderId: "order1" }, { namespace: TEST_ENV });
  assert.strictEqual(result.code, "HISTORICAL_ORDER_READ_ONLY");
  assert.strictEqual(rows.orders[0].status, "PAYMENT_REVIEW");
  assert.strictEqual(rows.referralCandidates.length, 1);
  assert.deepStrictEqual(rows.referralRelations, []);
  assert.strictEqual(rows.users[0].referrerUserId, undefined);
  assert.strictEqual(rows.adminAuditLogs.length, 0);
  rows.v3EconomicMembers = [{ _id: "V3_MEMBER:buyer1", domain: "V3", userId: "buyer1" }];
  rows.v3InitialMemberIdentities = [{ _id: "INITIAL_MEMBER:buyer1", domain: "V3", userId: "buyer1", memberId: "V3_MEMBER:buyer1", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: new Date(), effectiveAt: new Date() }];
  const transactionNo = "TEST_TX_ADMIN_1";
  const claimId = `PAYMENT_TX:${require("crypto").createHash("sha256").update(transactionNo).digest("hex")}`;
  rows.paymentTransactionClaims = [{ _id: claimId, status: "ACTIVE", orderId: "v3-order", normalizedTransactionNo: transactionNo }];
  rows.products = [{ _id: "mask", economicDomain: "V3", stock: 1 }];
  rows.orders.push({ _id: "v3-order", openid: "buyer", orderNo: "v3", status: "PAYMENT_REVIEW", economicDomain: "V3", businessBaseline: "V3-BUSINESS-BASELINE-20261031-REV2", buyerUserId: "buyer1", buyerMemberId: "V3_MEMBER:buyer1", items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }], goodsAmountFen: 45000, freightFen: 0, payAmountFen: 1, thirdPartyTransactionNoNormalized: transactionNo, paymentDeclaration: { thirdPartyTransactionNo: transactionNo, thirdPartyTransactionNoNormalized: transactionNo, amountFen: 45000 }, paymentReview: {} });
  Object.assign(rows.orders[1], { packageCode: "MASK", rewardConfigSnapshot: { directEligible: true },
    performanceConfigSnapshot: { teamPerformanceEligible: true, agentUpgradeEligible: true, directRecruitEligible: false } });
  rows.orders[1].paymentDeclaration.declaredAt = new Date("2026-11-01T00:00:00Z");
  async function review(action, extra = {}) {
    const read = await api.main({ action: "getOrder", orderId: "v3-order" }, { namespace: TEST_ENV });
    return api.main({ action, orderId: "v3-order", paymentReviewVersion: read.data.paymentReviewVersion, ...extra }, { namespace: TEST_ENV });
  }
  let v3 = await review("confirmPayment");
  assert.strictEqual(v3.code, "V3_PAYMENT_EVIDENCE_INVALID");
  assert.strictEqual(rows.orders[1].status, "PAYMENT_REVIEW");
  assert.strictEqual(rows.adminAuditLogs.length, 0);
  rows.orders[1].payAmountFen = 45000;
  rows.orders[1].items[0].subtotalFen = 1;
  v3 = await review("confirmPayment");
  assert.strictEqual(v3.code, "V3_PAYMENT_EVIDENCE_INVALID");
  rows.orders[1].items[0].subtotalFen = 45000;
  rows.v3InitialMemberIdentities[0].domain = "V2";
  v3 = await review("confirmPayment");
  assert.strictEqual(v3.code, "V3_MEMBER_NOT_READY");
  assert.strictEqual(rows.orders[1].status, "PAYMENT_REVIEW");
  rows.v3InitialMemberIdentities[0].domain = "V3";
  rows.orders[1].performanceConfigSnapshot.directRecruitEligible = true;
  v3 = await review("confirmPayment");
  assert.strictEqual(v3.code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
  assert.strictEqual(rows.products[0].stock, 1);
  assert.strictEqual(rows.adminAuditLogs.length, 0);
  rows.orders[1].performanceConfigSnapshot.directRecruitEligible = false;
  rows.paymentTransactionClaims[0].orderId = "other";
  v3 = await review("confirmPayment");
  assert.strictEqual(v3.code, "INVALID_TEST_TRANSACTION");
  assert.strictEqual(rows.orders[1].status, "PAYMENT_REVIEW");
  rows.paymentTransactionClaims[0].orderId = "v3-order";
  rows.orders[1].thirdPartyTransactionNoNormalized = "REAL_TX_1";
  v3 = await review("confirmPayment");
  assert.strictEqual(v3.code, "INVALID_TEST_TRANSACTION");
  rows.orders[1].thirdPartyTransactionNoNormalized = transactionNo;
  rows.orders[1].items[0].productId = "mask";
  rows.orders[1].paymentDeclaration.declaredAt = new Date("2026-11-01T00:00:00Z");
  const oldRead = await api.main({ action: "getOrder", orderId: "v3-order" }, { namespace: TEST_ENV });
  const withoutVersion = await api.main({ action: "confirmPayment", orderId: "v3-order" }, { namespace: TEST_ENV });
  assert.strictEqual(withoutVersion.code, "PAYMENT_DECLARATION_CHANGED");
  rows.orders[1].paymentDeclaration.payerName = "changed payer";
  for (const action of ["confirmPayment", "rejectPaymentDeclaration"]) {
    const changed = await api.main({ action, orderId: "v3-order", reason: "重新核对", paymentReviewVersion: oldRead.data.paymentReviewVersion }, { namespace: TEST_ENV });
    assert.strictEqual(changed.code, "PAYMENT_DECLARATION_CHANGED");
  }
  delete rows.orders[1].paymentDeclaration.payerName;
  rows.orders[1].paymentDeclaration.declaredAt = new Date("2026-11-01T00:00:01Z");
  for (const action of ["confirmPayment", "rejectPaymentDeclaration"]) {
    const stale = await api.main({ action, orderId: "v3-order", reason: "重新核对", paymentReviewVersion: oldRead.data.paymentReviewVersion }, { namespace: TEST_ENV });
    assert.strictEqual(stale.code, "PAYMENT_DECLARATION_CHANGED");
  }
  assert.strictEqual(rows.products[0].stock, 1);
  assert.strictEqual(rows.paymentTransactionClaims[0].status, "ACTIVE");
  assert.strictEqual(rows.adminAuditLogs.length, 0);
  beforeTransaction = () => { rows.orders[1].paymentDeclaration.declaredAt = new Date("2026-11-01T00:00:02Z"); };
  v3 = await review("confirmPayment");
  assert.strictEqual(v3.code, "PAYMENT_DECLARATION_CHANGED");
  assert.strictEqual(rows.products[0].stock, 1);
  assert.strictEqual(rows.orders[1].status, "PAYMENT_REVIEW");
  assert.strictEqual(rows.adminAuditLogs.length, 0);
  beforeTransaction = () => { rows.orders[1].paymentDeclaration.declaredAt = new Date("2026-11-01T00:01:00Z"); };
  v3 = await review("rejectPaymentDeclaration", { reason: "重新核对" });
  assert.strictEqual(v3.code, "PAYMENT_DECLARATION_CHANGED");
  assert.strictEqual(rows.orders[1].status, "PAYMENT_REVIEW");
  assert.strictEqual(rows.paymentTransactionClaims[0].status, "ACTIVE");
  assert.strictEqual(rows.adminAuditLogs.length, 0);
  const beforeReject = structuredClone(rows);
  v3 = await review("rejectPaymentDeclaration", { reason: "重新核对" });
  assert.strictEqual(v3.success, true);
  assert.strictEqual(rows.orders[1].status, "PENDING_PAYMENT");
  assert.ok(rows.orders[1].paymentReview.reviewedAt instanceof Date);
  assert.strictEqual(rows.paymentTransactionClaims[0].status, "RELEASED");
  rows = beforeReject;
  rows.users[0].participantStatus = "INACTIVE";
  rows.products[0].stock = 0;
  v3 = await review("confirmPayment");
  assert.strictEqual(v3.code, "INSUFFICIENT_STOCK");
  assert.strictEqual(rows.orders[1].status, "PAYMENT_REVIEW");
  assert.strictEqual(rows.adminAuditLogs.length, 0);
  rows.products[0].stock = 1;
  v3 = await review("confirmPayment");
  assert.strictEqual(v3.success, true);
  assert.deepStrictEqual(v3.data.referral, { bound: false, reason: "PENDING_RECEIPT" });
  assert.strictEqual(rows.orders[1].status, "PAID");
  assert.ok(rows.orders[1].paymentReview.confirmedAt instanceof Date);
  assert.strictEqual(rows.products[0].stock, 0);
  assert.strictEqual((await api.main({ action: "confirmPayment", orderId: "v3-order" }, { namespace: TEST_ENV })).code, "INVALID_ORDER_STATUS");
  assert.strictEqual(rows.products[0].stock, 0);
  assert.strictEqual(rows.adminAuditLogs.length, 1);
  assert.ok(!collectionsUsed.includes("referralRelations"));
  const repeat = await api.main({ action: "confirmPayment", orderId: "order1" }, { namespace: TEST_ENV });
  assert.strictEqual(repeat.success, false);
  assert.strictEqual(rows.adminAuditLogs.length, 1);
  console.log("V3 payment referral deferral tests passed");

  const envKeys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_PAYMENT_REVIEW"];
  const previousEnv = envKeys.map((key) => process.env[key]);
  try {
    for (const key of envKeys) delete process.env[key];
    assert.ok(!collectionsUsed.includes("v3FormalPaymentEvidence"));
    const actualTransactionNo = "FIXTURE-REFERENCE-001";
    const transactionHash = createHash("sha256").update(actualTransactionNo).digest("hex");
    const formalOrder = { ...structuredClone(rows.orders[1]), _id: "formal-order", orderNo: "formal-order-no",
      status: "PAYMENT_REVIEW", fundDomain: "FORMAL", isTestData: false, paymentReview: {},
      thirdPartyTransactionNoNormalized: actualTransactionNo };
    Object.assign(formalOrder.paymentDeclaration, { thirdPartyTransactionNo: actualTransactionNo,
      thirdPartyTransactionNoNormalized: actualTransactionNo });
    rows.orders.push(formalOrder);
    rows.v3FormalPaymentEvidence = [];
    rows.paymentTransactionClaims.push({ _id: `PAYMENT_TX:${transactionHash}`, status: "ACTIVE", domain: "V3", fundDomain: "FORMAL", isTestData: false,
      orderId: formalOrder._id, normalizedTransactionNo: actualTransactionNo });
    const ctx = { namespace: FORMAL_ENV };
    const formalAction = { action: "confirmFormalPayment", orderId: formalOrder._id, actualAmountFen: 45000, actualTransactionNo, bankReceivedDate: "2026-10-01", bankVoucherRef: "offline-archived-slip" };
    assert.strictEqual((await api.main({ ...formalAction, V3_FORMAL_PAYMENT_REVIEW: "enabled" }, ctx)).code, "TEST_ENVIRONMENT_REQUIRED");
    assert.strictEqual((await api.main(formalAction, { namespace: TEST_ENV })).code, "INVALID_REQUEST");
    assert.strictEqual((await api.main({ ...formalAction, action: "confirmPayment" }, { namespace: TEST_ENV })).code, "PAYMENT_ENVIRONMENT_MISMATCH");
    process.env.TCB_ENV = FORMAL_ENV;
    process.env.V3_FORMAL_PAYMENT_REVIEW = "enabled";
    adminAllowed = false;
    assert.strictEqual((await api.main(formalAction, ctx)).success, false);
    adminAllowed = true;
    const read = await api.main({ action: "getOrder", orderId: formalOrder._id }, ctx);
    assert.strictEqual(read.data.formalPaymentReview, true);
    assert.strictEqual((await api.main({ action: "confirmPayment", orderId: formalOrder._id }, ctx)).code, "INVALID_REQUEST");
    const confirm = (fields = {}) => api.main({ ...formalAction, paymentReviewVersion: read.data.paymentReviewVersion, ...fields }, ctx);
    assert.strictEqual((await confirm({ actualAmountFen: 44999 })).code, "V3_FORMAL_PAYMENT_EVIDENCE_INVALID");
    assert.strictEqual((await confirm({ actualTransactionNo: "TEST_TX_PROBE" })).code, "V3_FORMAL_PAYMENT_EVIDENCE_INVALID");
    rows.paymentTransactionClaims[1].orderId = "wrong-order";
    assert.strictEqual((await confirm()).code, "V3_FORMAL_PAYMENT_CLAIM_INVALID");
    rows.paymentTransactionClaims[1].orderId = formalOrder._id;
    assert.strictEqual((await confirm()).code, "INSUFFICIENT_STOCK");
    assert.strictEqual(rows.v3FormalPaymentEvidence.length, 0);
    assert.strictEqual(rows.orders[2].status, "PAYMENT_REVIEW");
    rows.products[0].stock = 2;
    assert.strictEqual((await confirm()).code, "INSUFFICIENT_STOCK");
    rows.products[0].fundDomain = "FORMAL";
    rows.products[0].isTestData = true;
    assert.strictEqual((await confirm()).code, "INSUFFICIENT_STOCK");
    assert.strictEqual(rows.products[0].stock, 2);
    assert.strictEqual(rows.v3FormalPaymentEvidence.length, 0);
    assert.strictEqual(rows.orders[2].status, "PAYMENT_REVIEW");
    rows.products[0].isTestData = false;
    assert.strictEqual((await confirm()).success, true);
    assert.strictEqual((await confirm()).success, true);
    assert.strictEqual(rows.products[0].stock, 1);
    assert.strictEqual(rows.orders[2].status, "PAID");
    assert.strictEqual(rows.v3FormalPaymentEvidence.length, 1);
    assert.strictEqual(rows.adminAuditLogs.length, 2);
    assert.strictEqual(validFormalPaymentEvidence(rows.orders[2], rows.v3FormalPaymentEvidence[0]), true);
    assert.strictEqual(validFormalPaymentEvidence(rows.orders[2], { ...rows.v3FormalPaymentEvidence[0], transactionHash: "other" }), false);
    console.log("Formal payment review mock: exact amount, claim, rollback, evidence and replay passed");
  } finally {
    envKeys.forEach((key, index) => {
      if (previousEnv[index] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[index];
    });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
