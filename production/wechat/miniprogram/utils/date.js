function pad(value) { return String(value).padStart(2, "0"); }

function beijingDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const timestamp = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return null;
  const shifted = new Date(timestamp + 8 * 60 * 60 * 1000);
  return Number.isFinite(shifted.getTime()) ? shifted : null;
}

function datePart(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function formatDate(value) {
  const date = beijingDate(value);
  return date ? datePart(date) : "";
}

function formatDateTime(value) {
  const date = beijingDate(value);
  return date ? `${datePart(date)} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}` : "";
}

module.exports = { formatDate, formatDateTime };
