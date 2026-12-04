// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("crypto");
const LEVELS = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
function promotionItemHash({ effectiveMonth, index, memberId, fromLevel, toLevel, lifetimePerformanceFen }) {
  if (typeof effectiveMonth !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(effectiveMonth)
    || !Number.isSafeInteger(index) || index < 0 || typeof memberId !== "string"
    || !memberId.startsWith("V3_MEMBER:") || memberId.length <= "V3_MEMBER:".length || memberId.trim() !== memberId
    || LEVELS.indexOf(fromLevel) < 0 || LEVELS.indexOf(toLevel) !== LEVELS.indexOf(fromLevel) + 1
    || !Number.isSafeInteger(lifetimePerformanceFen) || lifetimePerformanceFen < 0) {
    throw Object.assign(new Error("V3_MONTH_PLAN_ITEM_INVALID"), { code: "V3_MONTH_PLAN_ITEM_INVALID" });
  }
  return createHash("sha256").update(JSON.stringify(["V3_PROMOTION_PLAN_1", effectiveMonth, index, memberId, fromLevel, toLevel, lifetimePerformanceFen]), "utf8").digest("hex");
}
module.exports = { promotionItemHash };
