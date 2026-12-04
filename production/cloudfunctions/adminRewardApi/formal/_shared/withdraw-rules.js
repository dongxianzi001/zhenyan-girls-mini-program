// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const DEFAULT_WITHDRAW_RULES = Object.freeze({
  enabled: false,
  minimumAmountFen: 10000,
  maximumAmountFen: 0
});

function normalizeFen(value, fallback, field) {
  const amountFen = value === undefined || value === null || value === "" ? fallback : Number(value);
  if (!Number.isInteger(amountFen) || amountFen < 0) throw new Error(`${field} must be a non-negative integer`);
  return amountFen;
}

function normalizeWithdrawRules(value) {
  if (!value || typeof value !== "object") return Object.assign({}, DEFAULT_WITHDRAW_RULES);
  const minimumAmountFen = normalizeFen(value.minimumAmountFen, DEFAULT_WITHDRAW_RULES.minimumAmountFen, "minimumAmountFen");
  const maximumAmountFen = normalizeFen(value.maximumAmountFen, DEFAULT_WITHDRAW_RULES.maximumAmountFen, "maximumAmountFen");
  if (maximumAmountFen > 0 && maximumAmountFen < minimumAmountFen) throw new Error("maximumAmountFen must not be lower than minimumAmountFen");
  return {
    enabled: value.enabled === true,
    minimumAmountFen,
    maximumAmountFen
  };
}

module.exports = { DEFAULT_WITHDRAW_RULES, normalizeWithdrawRules };
