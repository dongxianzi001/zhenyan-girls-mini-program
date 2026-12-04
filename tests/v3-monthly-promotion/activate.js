const assert = require("assert");
const Module = require("module");
const { promotionItemHash } = require("../../cloudfunctions/shared/v3-monthly-plan-digest");
const cutoff = new Date("2026-10-31T16:00:00Z"); const before = new Date("2026-10-20T00:00:00Z");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" }; const month = "2026-11";
const item = { index: 0, memberId: "V3_MEMBER:a", fromLevel: "MEMBER", toLevel: "DISTRICT", lifetimePerformanceFen: 10000000 };
const preview = { effectiveMonth: month, effectiveAt: cutoff, snapshotDigest: "a".repeat(64), promotions: [{ ...item, effectiveAt: cutoff }] };
function seed() { const runId = `V3_PROMOTION_RUN:${month}`; return {
  v3MonthlyPromotionRuns: [{ _id: runId, domain: "V3", effectiveMonth: month, effectiveAt: cutoff, status: "PREPARING", snapshotDigest: preview.snapshotDigest,
    snapshotVerified: false, itemHashes: [promotionItemHash({ effectiveMonth: month, ...item })], planCount: 1, nextIndex: 0 }],
  v3MonthlyPromotionItems: [{ _id: `V3_PROMOTION_ITEM:${month}:0`, domain: "V3", runId, ...item, status: "PENDING" }],
  v3MonthlyPromotionControl: [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", firstMonth: month, lastCompletedMonth: null, businessStartAt: before,
    receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true }],
  v3ManualGrantMonths: [{ _id: `V3_GRANT_MONTH:${month}`, domain: "V3", month, status: "CLOSED", revision: 1, closedAt: cutoff }],
  v3ManualGradeGrants: [{ _id: `V3_MANUAL_GRANT:V3_MEMBER:b:${month}`, domain: "V3", source: "MANUAL", status: "APPROVED",
    userId: "b", memberId: "V3_MEMBER:b", targetLevel: "CITY", effectiveMonth: month, approvedBy: "admin", approvedAt: before, effectiveAt: cutoff }] }; }
function database(initial) { let state = structuredClone(initial); return { serverDate: () => cutoff, data: () => structuredClone(state), mutate(fn) { fn(state); },
  collection(name) { return collection(state, name); }, async runTransaction(fn) { const copy = structuredClone(state);
    const result = await fn({ collection: (name) => collection(copy, name) }); state = copy; return { result }; } }; }
function collection(state, name) { let where = {}; const c = { where(value) { where = value; return c; }, limit() { return c; },
  async get() { return { data: (state[name] || []).filter((row) => Object.entries(where).every(([k, v]) => row[k] === v)) }; },
  doc(id) { return { async update({ data }) { Object.assign(state[name].find((row) => row._id === id), data); } }; } }; return c; }
const original = Module.prototype.require; let activate; let mutateDuringScan = false;
try { Module.prototype.require = function (name) {
  if (name === "./v3-monthly-promotion-preview") return { previewMonthlyPromotions: async () => structuredClone(preview), scanV3: async (db) => {
    if (mutateDuringScan) db.mutate((state) => { state.v3ManualGrantMonths[0].revision += 1; });
    return db.data().v3ManualGradeGrants;
  } };
  return original.apply(this, arguments);
}; activate = require("../../cloudfunctions/shared/v3-monthly-promotion-activate").activateMonthlyPromotionRun; }
finally { Module.prototype.require = original; }
async function main() {
  const db = database(seed()); const args = { db, effectiveMonth: month, now: cutoff, runtimeContext: ctx };
  await assert.rejects(activate({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  const open = seed(); open.v3ManualGrantMonths[0].status = "OPEN";
  await assert.rejects(activate({ ...args, db: database(open) }), { code: "V3_MONTH_GRANTS_NOT_FENCED" });
  const missingGrant = seed(); missingGrant.v3ManualGradeGrants = [];
  const missingGrantDb = database(missingGrant);
  await assert.rejects(activate({ ...args, db: missingGrantDb }), { code: "V3_MONTH_GRANT_COUNT_MISMATCH" });
  assert.strictEqual(missingGrantDb.data().v3MonthlyPromotionRuns[0].status, "PREPARING");
  const missing = seed(); missing.v3MonthlyPromotionItems = [];
  await assert.rejects(activate({ ...args, db: database(missing) }), { code: "V3_MONTH_STAGE_CONFLICT" });
  const unready = seed(); unready.v3MonthlyPromotionControl[0].previousInstancesDrained = false;
  await assert.rejects(activate({ ...args, db: database(unready) }), { code: "V3_MONTH_CONTROL_NOT_READY" });
  const gap = seed(); gap.v3MonthlyPromotionControl[0].firstMonth = "2026-10"; gap.v3MonthlyPromotionControl[0].businessStartAt = new Date("2026-09-30T16:00:00Z");
  await assert.rejects(activate({ ...args, db: database(gap) }), { code: "V3_MONTH_PREDECESSOR_INCOMPLETE" });
  const late = seed(); late.v3ManualGradeGrants[0].approvedAt = cutoff;
  await assert.rejects(activate({ ...args, db: database(late) }), { code: "V3_MONTH_MANUAL_INVALID" });
  mutateDuringScan = true;
  await assert.rejects(activate({ ...args, db: database(seed()) }), { code: "V3_MONTH_GRANTS_NOT_FENCED" });
  mutateDuringScan = false;
  assert.deepStrictEqual(await activate(args), { activated: true, autoCount: 1, manualCount: 1 });
  assert.strictEqual(db.data().v3MonthlyPromotionRuns[0].status, "APPLYING");
  assert.strictEqual(db.data().v3MonthlyPromotionControl[0].activeMonth, month);
  assert.strictEqual(db.data().v3MonthlyPromotionRuns[0].manualGrantHashes.length, 1);
  assert.strictEqual((await activate(args)).reason, "ALREADY_ACTIVE");
  console.log("V3 monthly promotion activation tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
