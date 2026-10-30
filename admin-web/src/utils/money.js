export function fenToYuan(fen) { const value = Number(fen); return Number.isInteger(value) ? (value / 100).toFixed(2) : "0.00"; }
export function yuanToFen(value) { const text = String(value || "").trim(); if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(text)) return null; const [integer, decimal = ""] = text.split("."); return Number(integer) * 100 + Number(decimal.padEnd(2, "0")); }
