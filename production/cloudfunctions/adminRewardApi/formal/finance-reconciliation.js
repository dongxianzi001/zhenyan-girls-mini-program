const { createHash } = require("node:crypto");
const { validFormalPaymentEvidence } = require("./_shared/v3-formal-payment");

const fund = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const orders = { economicDomain: "V3", fundDomain: "FORMAL", isTestData: false };
const normalize = value => String(value || "").replace(/\s+/g, "").toUpperCase();

async function matchRows(db, collection, scope, field, values) {
  const keys = [...new Set(values.filter(Boolean))];
  const matches = new Map();
  for (let i = 0; i < keys.length; i += 20) {
    const filter = { ...scope, [field]: db.command.in(keys.slice(i, i + 20)) };
    let page;
    do {
      page = (await db.collection(collection).where(filter).orderBy("_id", "asc").limit(100).get()).data;
      for (const row of page) {
        if (!matches.has(row[field])) matches.set(row[field], []);
        matches.get(row[field]).push(row);
      }
      if (page.length === 100) filter._id = field === "_id" ? db.command.in(keys.slice(i, i + 20)).and(db.command.gt(page[99]._id)) : db.command.gt(page[99]._id);
    } while (page.length === 100);
  }
  return matches;
}

async function reconcileOrders(db, rows) {
  const numbers = rows.map(row => normalize(row.thirdPartyTransactionNoNormalized));
  const hash = number => createHash("sha256").update(number).digest("hex");
  const [byOrder, claims, duplicates] = await Promise.all([
    matchRows(db, "v3FormalPaymentEvidence", fund, "orderId", rows.map(row => row._id)),
    matchRows(db, "paymentTransactionClaims", fund, "_id", numbers.filter(Boolean).map(n => "PAYMENT_TX:" + hash(n))),
    matchRows(db, "v3FormalPaymentEvidence", fund, "transactionHash", numbers.filter(Boolean).map(hash))
  ]);
  return rows.map((order, i) => {
    const number = numbers[i], claim = claims.get("PAYMENT_TX:" + hash(number))?.[0];
    const evidence = byOrder.get(order._id) || [], proof = evidence.find(row => row._id === order.paymentReview?.evidenceId);
    const declaration = order.paymentDeclaration, issues = [];
    if (!proof) issues.push("缺少正式核款凭据");
    if (declaration && declaration.amountFen !== order.payAmountFen || proof && proof.amountFen !== order.payAmountFen) issues.push("金额不符");
    if (evidence.length > 1 || (duplicates.get(hash(number)) || []).length > 1 || claim && claim.orderId !== order._id) issues.push("流水号重复或归属冲突");
    if (!number || !declaration || normalize(declaration.thirdPartyTransactionNo) !== number ||
        declaration.thirdPartyTransactionNoNormalized !== number || claim?.status !== "ACTIVE" || claim.normalizedTransactionNo !== number) issues.push("交易号未核实");
    if (proof && !validFormalPaymentEvidence(order, proof)) issues.push("凭据与原订单不一致");
    if (proof && (typeof proof.bankVoucherRef !== "string" || !proof.bankVoucherRef.trim())) issues.push("缺原始银行凭据引用");
    if (proof) {
      const day = typeof proof.bankReceivedDate === "string" && /^20\d\d-\d\d-\d\d$/.test(proof.bankReceivedDate)
        ? Date.parse(proof.bankReceivedDate + "T00:00:00Z") : NaN;
      if (!Number.isFinite(day) || new Date(day).toISOString().slice(0,10) !== proof.bankReceivedDate ||
          !(proof.confirmedAt instanceof Date) || day > +proof.confirmedAt + 8 * 3600000) issues.push("银行实际到账日缺失或无效");
    }
    const verified = !order.economicExclusion && issues.length === 0;
    return { _id: order._id, orderNo: order.orderNo, status: order.status, createdAt: order.createdAt, excluded: Boolean(order.economicExclusion),
      payAmountFen: order.payAmountFen, declaredFen: declaration?.amountFen, actualFen: proof?.amountFen,
      bankReference: number, bankVoucherRef:proof?.bankVoucherRef, evidenceId: proof?._id, confirmedAt: proof?.confirmedAt || order.paymentReview?.confirmedAt,
      operator: proof?.confirmedBy || order.paymentReview?.confirmedBy, bankReceivedDate: proof?.bankReceivedDate, verified,
      resultText: order.economicExclusion ? "非经营订单" : verified ? "核验通过" : issues.join("、"), issues };
  });
}

module.exports = { reconcileOrders, matchRows, fund, orders };
