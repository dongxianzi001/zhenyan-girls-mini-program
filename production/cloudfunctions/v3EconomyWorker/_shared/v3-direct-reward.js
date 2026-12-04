// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const V3_FINANCE_RULE_VERSION = "V3_FINANCE_20261013_1";

// The caller must first establish that the amount is an eligible, verified
// goods amount; disputed discounts and refunds are not resolved here.
function calculateDirectRewardFen(eligibleGoodsAmountFen) {
  if (!Number.isSafeInteger(eligibleGoodsAmountFen) || eligibleGoodsAmountFen <= 0) {
    throw new RangeError("INVALID_ELIGIBLE_GOODS_AMOUNT_FEN");
  }

  const whole = Math.floor(eligibleGoodsAmountFen / 5);
  const remainder = eligibleGoodsAmountFen % 5;
  return whole + (remainder >= 3 ? 1 : 0);
}

module.exports = { V3_FINANCE_RULE_VERSION, calculateDirectRewardFen };
