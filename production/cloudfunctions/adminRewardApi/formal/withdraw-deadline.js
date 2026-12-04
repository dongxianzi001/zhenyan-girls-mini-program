// 国务院办公厅年度放假通知 202511/content_7047091、202611/content_7085102。
const calendar = {
  2026: { holidays: ["0101-0103","0215-0223","0404-0406","0501-0505","0619-0621","0925-0927","1001-1007"], working: ["0104","0214","0228","0509","0920","1010"] },
  2027: { holidays: ["0101-0103","0205-0213","0403-0405","0501-0505","0609-0609","0915-0915","1001-1007"], working: ["0131","0214","0508","0926","1009"] }
};
function withdrawalDeadline(createdAt) {
  if (!(createdAt instanceof Date) || !Number.isFinite(+createdAt)) return null;
  const day = new Date(+createdAt + 8 * 3600000);
  day.setUTCHours(0, 0, 0, 0);
  let remaining = 3;
  while (remaining) {
    day.setUTCDate(day.getUTCDate() + 1);
    const year = calendar[day.getUTCFullYear()];
    if (!year) return null;
    const md = day.toISOString().slice(5,10).replace("-", "");
    const workday = year.working.includes(md) || (day.getUTCDay() > 0 && day.getUTCDay() < 6 &&
      !year.holidays.some(range => md >= range.slice(0,4) && md <= range.slice(5)));
    if (workday) remaining--;
  }
  return new Date(+day + (16 * 3600 - 1) * 1000);
}
module.exports = { withdrawalDeadline };
