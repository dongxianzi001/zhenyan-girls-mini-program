const assert = require("assert");
const { formatDate, formatDateTime } = require("../../miniprogram/utils/date");
for (const timezone of ["UTC", "America/Los_Angeles", "Asia/Shanghai"]) {
  process.env.TZ = timezone;
  assert.strictEqual(formatDateTime("2026-12-31T16:05:06Z"), "2027-01-01 00:05:06");
  assert.strictEqual(formatDate(new Date("2026-10-31T15:59:59Z")), "2026-10-31");
  assert.strictEqual(formatDate("2026-10-31T16:00:00Z"), "2026-11-01");
  assert.strictEqual(formatDateTime(0), "1970-01-01 08:00:00");
  assert.strictEqual(formatDateTime("invalid"), "");
  assert.strictEqual(formatDate(null), "");
}
console.log("Mini program business timestamps use Beijing time");
