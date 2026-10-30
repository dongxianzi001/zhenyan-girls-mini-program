export function downloadCsv(filename, headers, rows) {
  const escape = (value) => `"${String(value === undefined || value === null ? "" : value).replace(/"/g, '""')}"`;
  const content = [headers.map((item) => escape(item.label)).join(","), ...rows.map((row) => headers.map((item) => escape(item.value(row))).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
