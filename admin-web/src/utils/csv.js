function escapeCell(value) {
  const text = String(value ?? "");
  const plainNumber = /^[+-]?\d+(?:\.\d+)?$/.test(text);
  const formulaLike = /^\s*[=+\-@＝＋－＠]/u.test(text) || /^[\t\r\n]/u.test(text);
  // A visible prefix remains ordinary text when a spreadsheet re-saves the CSV.
  const cell = formulaLike && !plainNumber ? `文本：${text}` : text;
  return `"${cell.replace(/"/g, '""')}"`;
}

export function downloadCsv(filename, headers, rows) {
  const content = [headers.map((item) => escapeCell(item.label)).join(","),
    ...rows.map((row) => headers.map((item) => escapeCell(item.value(row))).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
