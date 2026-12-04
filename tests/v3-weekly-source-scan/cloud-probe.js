// Read-only TEST probe; the build injects the current scanEvents implementation.
const cloud = require("wx-server-sdk");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const real = cloud.database();
const date = (value) => value instanceof Date && Number.isFinite(value.getTime());
const PAGE_SIZE = 100, MAX_RECORDS = 5000;
function fail(code) { throw Object.assign(new Error(code), { code }); }
// SCAN_EVENTS_IMPLEMENTATION
const db = {
  command: real.command,
  collection(name) {
    if (name !== "v3EconomicEvents") throw new Error("PROBE_COLLECTION_FORBIDDEN");
    return real.collection("v3SameLevelEconomyProbe20261111");
  }
};
exports.main = async (event, context = {}) => {
  const ids = [process.env.TCB_ENV, process.env.SCF_NAMESPACE, context.namespace].filter(Boolean);
  if (!ids.length || ids.some((id) => id !== "zhenyan-test-d2grtc0azb3718b06")) return { success: false, code: "TEST_ONLY" };
  try {
    const at = new Date(1793016000000), end = new Date(at.getTime() + 1);
    const month = await scanEvents(db, { start: at, end, includeStart: true, includeEnd: false });
    const week = await scanEvents(db, { start: at, end });
    const c = real.command;
    const first = await db.collection("v3EconomicEvents").where({ domain: "V3", receivedAt: c.gte(at).and(c.lt(end)) }).orderBy("_id", "asc").limit(1).get();
    const second = first.data.length ? await db.collection("v3EconomicEvents").where({ domain: "V3", receivedAt: c.gte(at).and(c.lt(end)), _id: c.gt(first.data[0]._id) }).orderBy("_id", "asc").limit(1).get() : { data: [] };
    return { success: month.length === 2 && week.length === 0 && first.data.length === 1 && second.data.length === 1 && first.data[0]._id !== second.data[0]._id,
      monthCount: month.length, weekCount: week.length, firstPage: first.data.length, secondPage: second.data.length };
  } catch (error) { return { success: false, code: String(error.code || "PROBE_FAILED") }; }
};
