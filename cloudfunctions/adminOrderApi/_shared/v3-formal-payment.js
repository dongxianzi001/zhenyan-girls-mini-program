// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("node:crypto");
const { CLAIMS, normalizeThirdPartyTransactionNo } = require("./payment-transaction");
const { inFormalEnvironment, isFormalOrder } = require("./v3-formal-order-runtime");

const EVIDENCE = "v3FormalPaymentEvidence";

function isFormalPaymentRuntime(env, context) {
  return env?.V3_FORMAL_PAYMENT_REVIEW === "enabled" && inFormalEnvironment(env, context);
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code, isBusinessError: true });
}

function paymentHash(normalizedNo) {
  return createHash("sha256").update(normalizedNo).digest("hex");
}

function validFormalPaymentEvidence(order, evidence) {
  const normalizedNo = order?.thirdPartyTransactionNoNormalized;
  const review = order?.paymentReview;
  if (!isFormalOrder(order) || typeof normalizedNo !== "string" || !normalizedNo || /^TEST_TX_/i.test(normalizedNo)
    || !evidence || evidence.domain !== "V3" || evidence.fundDomain !== "FORMAL" || evidence.isTestData !== false
    || evidence.status !== "CONFIRMED" || review?.status !== "CONFIRMED" || !/^[a-f0-9]{64}$/.test(review.reviewVersion || "")
    || evidence._id !== `V3_FORMAL_PAYMENT:${order._id}` || evidence._id !== review.evidenceId || evidence.orderId !== order._id
    || !Number.isSafeInteger(evidence.amountFen) || evidence.amountFen <= 0 || evidence.amountFen !== order.payAmountFen
    || evidence.reviewVersion !== review.reviewVersion || typeof evidence.confirmedBy !== "string"
    || !evidence.confirmedBy.trim() || evidence.confirmedBy !== review.confirmedBy
    || !(evidence.confirmedAt instanceof Date) || !Number.isFinite(evidence.confirmedAt.getTime())
    || evidence.confirmedAt.getTime() !== review.confirmedAt?.getTime?.()) return false;
  const hash = paymentHash(normalizedNo);
  return evidence.transactionHash === hash && evidence.claimId === `PAYMENT_TX:${hash}`;
}

async function find(transaction, collection, id) {
  return (await transaction.collection(collection).where({ _id: id }).limit(1).get()).data[0] || null;
}

// Called by the authenticated payment review inside the order and stock transaction.
async function recordFormalPaymentEvidence({ transaction, order, confirmedBy, reviewVersion, actualAmountFen, actualTransactionNo, confirmedAt, bankReceivedDate, bankVoucherRef }) {
  if (order?.economicExclusion) fail("V3_NON_OPERATING_ORDER", "该订单已登记为非经营订单，不能确认正式到账");
  const declaration = order?.paymentDeclaration;
  if (!isFormalOrder(order) || !declaration || !confirmedBy || !/^[a-f0-9]{64}$/.test(reviewVersion || "")
    || !Number.isSafeInteger(actualAmountFen) || actualAmountFen <= 0 || order.payAmountFen !== actualAmountFen
    || declaration.amountFen !== actualAmountFen || !(confirmedAt instanceof Date) || !Number.isFinite(confirmedAt.getTime())
    || !(declaration.declaredAt instanceof Date) || !Number.isFinite(declaration.declaredAt.getTime())
    || declaration.declaredAt > confirmedAt) {
    fail("V3_FORMAL_PAYMENT_EVIDENCE_INVALID", "正式到账信息与待审核订单不一致");
  }
  const normalizedNo = normalizeThirdPartyTransactionNo(actualTransactionNo);
  if (normalizedNo.startsWith("TEST_TX_") || normalizedNo !== order.thirdPartyTransactionNoNormalized
    || normalizedNo !== declaration.thirdPartyTransactionNoNormalized
    || normalizeThirdPartyTransactionNo(declaration.thirdPartyTransactionNo) !== normalizedNo) {
    fail("V3_FORMAL_PAYMENT_EVIDENCE_INVALID", "实际到账交易单号与付款申报不一致");
  }
  const transactionHash = paymentHash(normalizedNo);
  const claimId = `PAYMENT_TX:${transactionHash}`;
  const claim = await find(transaction, CLAIMS, claimId);
  if (!claim || claim.status !== "ACTIVE" || claim.orderId !== order._id || claim.normalizedTransactionNo !== normalizedNo
    || claim.domain !== "V3" || claim.fundDomain !== "FORMAL" || claim.isTestData !== false) {
    fail("V3_FORMAL_PAYMENT_CLAIM_INVALID", "到账交易单号归属异常，请重新核对");
  }
  const evidenceId = `V3_FORMAL_PAYMENT:${order._id}`;
  const existing = await find(transaction, EVIDENCE, evidenceId);
  const day = typeof bankReceivedDate === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(bankReceivedDate)
    ? new Date(bankReceivedDate + "T00:00:00Z") : null;
  const confirmationDay = new Date(confirmedAt.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  if ((!existing || bankReceivedDate != null) && (!day || !Number.isFinite(+day)
    || day.toISOString().slice(0, 10) !== bankReceivedDate || bankReceivedDate > confirmationDay)) {
    fail("INVALID_BANK_RECEIPT_DATE", "请按银行回单填写有效的北京时间到账日期");
  }
  if (existing && bankReceivedDate != null && existing.bankReceivedDate !== bankReceivedDate) {
    fail("V3_FORMAL_PAYMENT_EVIDENCE_CONFLICT", "银行到账日期与原核款凭据不一致");
  }
  if ((!existing || bankVoucherRef != null) && (typeof bankVoucherRef !== "string" || !bankVoucherRef.trim()
      || bankVoucherRef.length > 160 || /[\x00-\x1f]/.test(bankVoucherRef))) {
    fail("INVALID_BANK_VOUCHER", "请填写原始银行凭据的归档编号");
  }
  if (existing && bankVoucherRef != null && existing.bankVoucherRef !== bankVoucherRef.trim())
    fail("V3_FORMAL_PAYMENT_EVIDENCE_CONFLICT", "原始凭据引用与已核款记录不一致");
  const evidence = { _id: evidenceId, domain: "V3", fundDomain: "FORMAL", isTestData: false,
    status: "CONFIRMED", orderId: order._id, amountFen: actualAmountFen, transactionHash, claimId,
    reviewVersion, confirmedBy, confirmedAt, bankReceivedDate, bankVoucherRef: bankVoucherRef?.trim() };
  if (existing) {
    if (!validFormalPaymentEvidence(order, existing) || existing.reviewVersion !== reviewVersion) {
      fail("V3_FORMAL_PAYMENT_EVIDENCE_CONFLICT", "正式到账凭据与当前确认不一致");
    }
    return { evidenceId, created: false };
  }
  if (order.status !== "PAYMENT_REVIEW" || order.paymentReview?.evidenceId) {
    fail("V3_FORMAL_PAYMENT_EVIDENCE_CONFLICT", "该订单未处于可记录正式到账的状态");
  }
  await transaction.collection(EVIDENCE).add({ data: evidence });
  return { evidenceId, created: true };
}

module.exports = { isFormalOrder, isFormalPaymentRuntime, validFormalPaymentEvidence, recordFormalPaymentEvidence };
