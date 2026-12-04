/** 金额在业务与数据库中统一使用整数分，避免浮点精度问题。 */
function fenToYuan(fen) {
  const amount = Number(fen);
  if (!Number.isInteger(amount)) return "0.00";
  return (amount / 100).toFixed(2);
}

function formatNumber(value, maximumFractionDigits) {
  const parts = Number(value || 0).toFixed(maximumFractionDigits).split(".");
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (parts[1]) parts[1] = parts[1].replace(/0+$/, "");
  return parts[1] ? parts.join(".") : parts[0];
}

function fenToReadableCurrency(fen) {
  const amount = Number(fen);
  return `¥${formatNumber(Number.isFinite(amount) ? amount / 100 : 0, 2)}`;
}

function fenToCompactCurrency(fen) {
  const amount = Number(fen);
  const yuan = Number.isFinite(amount) ? amount / 100 : 0;
  if (Math.abs(yuan) >= 10000) return `${formatNumber(yuan / 10000, 2)}万元`;
  return `¥${formatNumber(yuan, 2)}`;
}

function yuanToFen(yuan) {
  const value = String(yuan).trim();
  if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(value)) return null;
  const parts = value.split(".");
  const integerPart = Number(parts[0]);
  const decimalPart = (parts[1] || "").padEnd(2, "0");
  return integerPart * 100 + Number(decimalPart);
}

module.exports = { fenToYuan, fenToReadableCurrency, fenToCompactCurrency, yuanToFen };
