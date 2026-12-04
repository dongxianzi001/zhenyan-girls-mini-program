// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("crypto");
const date = (v) => v instanceof Date && Number.isFinite(v.getTime());
function evidenceHash(event, order, recipients) {
  if (!event || !order || !date(event.receivedAt) || !date(order.paidAt) || !date(order.shippedAt)
    || !Array.isArray(event.ancestorMemberIds) || !Array.isArray(order.items) || !Array.isArray(recipients)
    || recipients.some((row) => !row || typeof row.memberId !== "string" || typeof row.level !== "string")) {
    throw Object.assign(new Error("V3_WEEK_EVIDENCE_INVALID"), { code: "V3_WEEK_EVIDENCE_INVALID" });
  }
  const fields = ["V3_WEEK_EVIDENCE_1", event._id, event.orderId, event.buyerMemberId, event.buyerUserId, event.amountFen,
    event.receivedAt.toISOString(), event.packageCode, event.ancestorMemberIds, order.paidAt.toISOString(), order.shippedAt.toISOString(),
    order.items.map((item) => [item.productType, item.priceFen, item.quantity, item.subtotalFen]),
    event.rewardConfigSnapshot && event.rewardConfigSnapshot.directEligible,
    order.rewardConfigSnapshot && order.rewardConfigSnapshot.directEligible,
    event.performanceConfigSnapshot && event.performanceConfigSnapshot.teamPerformanceEligible,
    order.performanceConfigSnapshot && order.performanceConfigSnapshot.teamPerformanceEligible,
    recipients.map((row) => [row.memberId, row.level])];
  if (order.packagePolicyVersion === "V3_CONFIGURED_PACKAGE_1") {
    fields.push(order.packagePolicyVersion, order.items.map((item) => item.productId),
      event.performanceConfigSnapshot && event.performanceConfigSnapshot.agentUpgradeEligible,
      event.performanceConfigSnapshot && event.performanceConfigSnapshot.directRecruitEligible);
  }
  return createHash("sha256").update(JSON.stringify(fields), "utf8").digest("hex");
}

// Keep the existing combined hash intact for already staged weekly runs.
// DIRECT evidence must not depend on unresolved market recipients.
function directEvidenceHash(event, order) {
  return createHash("sha256")
    .update("V3_WEEK_DIRECT_EVIDENCE_1:", "utf8")
    .update(evidenceHash(event, order, []), "utf8")
    .digest("hex");
}
module.exports = { evidenceHash, directEvidenceHash };
