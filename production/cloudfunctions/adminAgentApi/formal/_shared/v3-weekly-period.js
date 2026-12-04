// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TUESDAY_CUTOFF_MS = 22 * 60 * 60 * 1000;

function weeklySettlementDate(receivedAt) {
  if (!(receivedAt instanceof Date) || !Number.isFinite(receivedAt.getTime())) {
    throw new RangeError("INVALID_RECEIVED_AT");
  }
  const local = new Date(receivedAt.getTime() + SHANGHAI_OFFSET_MS);
  const day = local.getUTCDay();
  const localTime = local.getUTCHours() * 3600000 + local.getUTCMinutes() * 60000
    + local.getUTCSeconds() * 1000 + local.getUTCMilliseconds();
  // The customer confirmed that the exact Tuesday 22:00 instant is in this week.
  let daysUntilWednesday = (3 - day + 7) % 7;
  if (daysUntilWednesday === 0 || (day === 2 && localTime > TUESDAY_CUTOFF_MS)) {
    daysUntilWednesday += 7;
  }
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return new Date(midnight + daysUntilWednesday * DAY_MS).toISOString().slice(0, 10);
}

module.exports = { weeklySettlementDate };
