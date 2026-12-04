// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const crypto = require("crypto");

const CLAIMS = "paymentTransactionClaims";

function businessError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.isBusinessError = true;
  return error;
}

function normalizeThirdPartyTransactionNo(value) {
  const normalized = String(value || "").trim().replace(/\s+/g, "").toUpperCase();
  if (!normalized || normalized.length > 100) {
    throw businessError("INVALID_THIRD_PARTY_TRANSACTION", "请填写有效的第三方交易单号");
  }
  return normalized;
}

function claimId(transactionNo) {
  return `PAYMENT_TX:${crypto.createHash("sha256").update(transactionNo).digest("hex")}`;
}

function historyEntry(action, orderId, at, reason) {
  return { action, orderId, at, reason: String(reason || "").slice(0, 300) };
}

async function findClaim(transaction, id) {
  const result = await transaction.collection(CLAIMS).where({ _id: id }).limit(1).get();
  return result.data[0] || null;
}

async function claimTransactionNo(transaction, db, { transactionNo, orderId, orderNo, formal = false }) {
  const normalized = normalizeThirdPartyTransactionNo(transactionNo);
  const _id = claimId(normalized);
  const existing = await findClaim(transaction, _id);
  if (existing && (formal ? existing.fundDomain !== "FORMAL" || existing.isTestData !== false
    : existing.fundDomain === "FORMAL" || existing.isTestData === false)) {
    throw businessError("THIRD_PARTY_TRANSACTION_CONFLICT", "该第三方交易单号属于其他资金域");
  }
  if (existing && existing.status === "ACTIVE" && existing.orderId !== orderId) {
    throw businessError("THIRD_PARTY_TRANSACTION_CONFLICT", "该第三方交易单号已关联其他订单，请核对后重新提交。");
  }
  if (existing && existing.status === "ACTIVE") {
    return { normalized, claim: existing, alreadyClaimed: true };
  }

  const now = db.serverDate();
  const history = Array.isArray(existing && existing.history) ? existing.history.slice(-19) : [];
  history.push(historyEntry("CLAIMED", orderId, now));
  const data = {
    ...(formal ? { domain: "V3", fundDomain: "FORMAL", isTestData: false } : {}),
    normalizedTransactionNo: normalized,
    status: "ACTIVE",
    orderId,
    orderNo: String(orderNo || ""),
    claimedAt: now,
    releasedAt: null,
    releaseReason: "",
    history,
    updatedAt: now
  };
  if (existing) {
    await transaction.collection(CLAIMS).doc(existing._id).update({ data });
    return { normalized, claim: Object.assign({}, existing, data), alreadyClaimed: false };
  }
  await transaction.collection(CLAIMS).add({ data: Object.assign({ _id, createdAt: now }, data) });
  return { normalized, claim: Object.assign({ _id, createdAt: now }, data), alreadyClaimed: false };
}

async function releaseTransactionNo(transaction, db, { transactionNo, orderId, orderNo, reason, formal = false }) {
  const raw = String(transactionNo || "").trim();
  if (!raw) return { released: false };
  const normalized = normalizeThirdPartyTransactionNo(raw);
  const existing = await findClaim(transaction, claimId(normalized));
  if (formal && (!existing || existing.domain !== "V3" || existing.fundDomain !== "FORMAL" || existing.isTestData !== false
    || existing.normalizedTransactionNo !== normalized || existing.orderNo !== orderNo
    || existing.status !== "ACTIVE" || existing.orderId !== orderId)) {
    throw businessError("THIRD_PARTY_TRANSACTION_CONFLICT", "正式交易单号归属异常，请核对后重试");
  }
  if (!existing || existing.status !== "ACTIVE" || existing.orderId !== orderId) return { released: false };
  const now = db.serverDate();
  const history = Array.isArray(existing.history) ? existing.history.slice(-19) : [];
  history.push(historyEntry("RELEASED", orderId, now, reason));
  const updated = await transaction.collection(CLAIMS).doc(existing._id).update({
    data: {
      status: "RELEASED",
      releasedAt: now,
      releaseReason: String(reason || "").slice(0, 300),
      history,
      updatedAt: now
    }
  });
  if (formal && updated?.stats?.updated !== 1) {
    throw businessError("THIRD_PARTY_TRANSACTION_CONFLICT", "正式交易单号状态已变化，请刷新后重试");
  }
  return { released: true };
}

module.exports = {
  CLAIMS,
  claimTransactionNo,
  normalizeThirdPartyTransactionNo,
  releaseTransactionNo
};
