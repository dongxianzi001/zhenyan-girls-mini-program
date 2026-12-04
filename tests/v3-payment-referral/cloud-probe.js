// Isolated TEST-only probe; business.js is the unmodified adminOrderApi entry.
const cloud = require("wx-server-sdk");
const Module = require("module");
const crypto = require("crypto");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const real = cloud.database();
const COLLECTION = "v3PaymentGuardProbeS10";
const allowed = new Set(["orders", "users", "products", "v3EconomicMembers", "v3InitialMemberIdentities", "paymentTransactionClaims", "adminAuditLogs"]);
function scoped(base, name) {
  if (!allowed.has(name)) throw Error("PROBE_COLLECTION_FORBIDDEN");
  const target = base.collection(COLLECTION);
  return {
    where(query) { return target.where({ ...query, probeKind: name }); },
    doc(id) { return target.doc(id); },
    add({ data }) { return target.add({ data: { ...data, probeKind: name } }); }
  };
}
const db = { command: real.command, serverDate: () => real.serverDate(), collection: (name) => scoped(real, name),
  runTransaction: (fn) => real.runTransaction((tx) => fn({ collection: (name) => scoped(tx, name) })) };
const original = Module._load;
let api;
try {
  Module._load = function(name, parent, isMain) {
    if (parent && parent.filename.endsWith("business.js") && name === "wx-server-sdk") return { DYNAMIC_CURRENT_ENV: cloud.DYNAMIC_CURRENT_ENV, init() {}, database: () => db };
    if (parent && parent.filename.endsWith("business.js") && name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: true, identity: { uid: "isolated-test-admin" } }) };
    return original.apply(this, arguments);
  };
  api = require("./business");
} finally { Module._load = original; }
exports.main = async (event = {}, context = {}) => {
  const runtime = [process.env.TCB_ENV, process.env.SCF_NAMESPACE, context.namespace].filter(Boolean);
  if (!runtime.length || runtime.some((id) => id !== "zhenyan-test-d2grtc0azb3718b06") || !process.env.PROBE_TOKEN || event.token !== process.env.PROBE_TOKEN) return { success: false, code: "PROBE_DENIED" };
  try {
    const suffix = crypto.randomBytes(8).toString("hex"), user = `review_${suffix}`, orderId = `order_${suffix}`;
    const memberId = `V3_MEMBER:${user}`, txNo = `TEST_TX_REVIEW_${suffix.toUpperCase()}`;
    const claimId = `PAYMENT_TX:${crypto.createHash("sha256").update(txNo).digest("hex")}`;
    const now = new Date(), baseline = "V3-BUSINESS-BASELINE-20261031-REV2";
    const order = { _id: orderId, openid: user, orderNo: orderId, status: "PAYMENT_REVIEW", economicDomain: "V3", businessBaseline: baseline,
      buyerUserId: user, buyerMemberId: memberId, packageCode: "MASK", goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0,
      items: [{ productId: `product_${suffix}`, productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }],
      rewardConfigSnapshot: { directEligible: true }, performanceConfigSnapshot: { teamPerformanceEligible: true, agentUpgradeEligible: true, directRecruitEligible: false },
      thirdPartyTransactionNoNormalized: txNo, paymentDeclaration: { thirdPartyTransactionNo: txNo, thirdPartyTransactionNoNormalized: txNo,
        amountFen: 45000, payerName: "test", paymentTime: now, declaredAt: now }, paymentReview: {} };
    const records = [["users", { _id: user, openid: user, status: "active" }], ["orders", order],
      ["products", { _id: `product_${suffix}`, economicDomain: "V3", stock: 1 }],
      ["v3EconomicMembers", { _id: memberId, userId: user, domain: "V3" }],
      ["v3InitialMemberIdentities", { _id: `INITIAL_MEMBER:${user}`, userId: user, memberId, domain: "V3", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: now, effectiveAt: now }],
      ["paymentTransactionClaims", { _id: claimId, status: "ACTIVE", orderId, normalizedTransactionNo: txNo }]];
    for (const [kind, data] of records) await db.collection(kind).add({ data });
    const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
    const old = await api.main({ action: "getOrder", orderId }, ctx);
    if (!old.success || !old.data.paymentReviewVersion) throw Error("PROBE_READ_FAILED");
    await db.collection("orders").doc(orderId).update({ data: { "paymentDeclaration.payerName": "changed" } });
    const stale = await api.main({ action: "confirmPayment", orderId, paymentReviewVersion: old.data.paymentReviewVersion }, ctx);
    const fresh = await api.main({ action: "getOrder", orderId }, ctx);
    const paid = await Promise.all([1, 2].map(() => api.main({ action: "confirmPayment", orderId, paymentReviewVersion: fresh.data.paymentReviewVersion }, ctx)));
    const product = (await db.collection("products").where({ _id: `product_${suffix}` }).limit(1).get()).data[0];
    const savedOrder = (await db.collection("orders").where({ _id: orderId }).limit(1).get()).data[0];
    const confirmedAtIsDate = savedOrder.paymentReview.confirmedAt instanceof Date && Number.isFinite(savedOrder.paymentReview.confirmedAt.getTime());
    const audits = await db.collection("adminAuditLogs").where({ orderId }).limit(10).get();
    return { success: stale.code === "PAYMENT_DECLARATION_CHANGED" && paid.filter((entry) => entry.success).length === 1
        && paid.filter((entry) => entry.code === "INVALID_ORDER_STATUS").length === 1 && product.stock === 0 && audits.data.length === 1 && confirmedAtIsDate,
      staleCode: stale.code, successCount: paid.filter((entry) => entry.success).length,
      rejectedCodes: paid.filter((entry) => !entry.success).map((entry) => entry.code), remainingStock: product.stock, auditCount: audits.data.length, confirmedAtIsDate };
  } catch (error) { return { success: false, code: String(error.code || "PROBE_FAILED") }; }
};
