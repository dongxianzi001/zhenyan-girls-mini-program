const assert = require("assert");
const { approveV3ManualGrant, applyV3ManualGrant, closeV3ManualGrantMonth, monthStart } = require("../../cloudfunctions/shared/v3-manual-grant");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const approvedAt = new Date("2026-10-20T03:00:00Z");
let state = { v3EconomicMembers: [{ _id: "V3_MEMBER:u", domain: "V3", userId: "u", identityLevel: "MEMBER", lifetimePerformanceFen: 123 }],
  v3InitialMemberIdentities: [{ _id: "INITIAL_MEMBER:u", domain: "V3", userId: "u", memberId: "V3_MEMBER:u", type: "INITIAL_MEMBER", level: "MEMBER", effectiveAt: new Date("2026-10-01Z") }],
  v3ManualGradeGrants: [], v3ManualGrantMonths: [], v3GradeEvents: [], wallets: [{ _id: "old", availableBalanceFen: 100 }] };
const db = { command: { inc: (value) => ({ op: "inc", value }) }, serverDate: () => approvedAt, async runTransaction(callback) {
  const copy = structuredClone(state);
  const tx = { collection(name) { return {
    where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: (copy[name] || []).filter((row) => row._id === _id) }) }) }),
    doc: (id) => ({ update: async ({ data }) => { const row = copy[name].find((item) => item._id === id); for (const [key, value] of Object.entries(data)) row[key] = value && value.op === "inc" ? row[key] + value.value : value; } }),
    add: async ({ data }) => { if (copy[name].some((row) => row._id === data._id)) throw new Error("duplicate key"); copy[name].push(data); }
  }; } };
  const result = await callback(tx); state = copy; return { result };
} };
async function main() {
  assert.strictEqual(monthStart("2026-11").toISOString(), "2026-10-31T16:00:00.000Z");
  assert.throws(() => monthStart("2026-13"), { code: "V3_GRANT_MONTH_INVALID" });
  const args = { db, userId: "u", targetLevel: "PROVINCE", effectiveMonth: "2026-11", operatorId: "admin", now: approvedAt, runtimeContext: ctx };
  await assert.rejects(approveV3ManualGrant({ ...args, runtimeContext: {} }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  await assert.rejects(approveV3ManualGrant({ ...args, now: monthStart("2026-11") }), { code: "V3_GRANT_MUST_BE_APPROVED_IN_ADVANCE" });
  const runTransaction = db.runTransaction;
  let attempts = 0;
  db.runTransaction = async (callback) => {
    attempts++;
    if (attempts !== 1) return runTransaction(callback);
    const before = structuredClone(state);
    await runTransaction(callback);
    state = before;
    throw Object.assign(new Error("conflict"), { code: "DATABASE_TRANSACTION_CONFLICT" });
  };
  let clockReads = 0;
  await assert.rejects(approveV3ManualGrant({ ...args, now: undefined, clock: () => new Date(monthStart("2026-11").getTime() + (clockReads++ >= 2 ? 0 : -1)) }), { code: "V3_GRANT_MUST_BE_APPROVED_IN_ADVANCE" });
  db.runTransaction = runTransaction;
  assert.strictEqual(attempts, 2); assert.strictEqual(state.v3ManualGradeGrants.length, 0);
  assert.strictEqual(state.v3ManualGrantMonths.length, 0);
  clockReads = 0;
  await assert.rejects(approveV3ManualGrant({ ...args, now: undefined, clock: () => new Date(monthStart("2026-11").getTime() + (clockReads++ ? 0 : -1)) }), { code: "V3_GRANT_MUST_BE_APPROVED_IN_ADVANCE" });
  assert.strictEqual(state.v3ManualGradeGrants.length, 0); assert.strictEqual(state.v3ManualGrantMonths.length, 0);
  assert.strictEqual((await approveV3ManualGrant(args)).created, true);
  assert.strictEqual((await approveV3ManualGrant(args)).created, false);
  assert.strictEqual(state.v3ManualGrantMonths[0].revision, 1);
  await assert.rejects(approveV3ManualGrant({ ...args, targetLevel: "CITY" }), { code: "V3_GRANT_CONFLICT" });
  await assert.rejects(closeV3ManualGrantMonth({ db, month: "2026-11", now: approvedAt, runtimeContext: ctx }), { code: "V3_GRANT_MONTH_NOT_DUE" });
  assert.strictEqual((await closeV3ManualGrantMonth({ db, month: "2026-11", now: monthStart("2026-11"), runtimeContext: ctx })).closed, true);
  assert.strictEqual((await closeV3ManualGrantMonth({ db, month: "2026-11", now: monthStart("2026-11"), runtimeContext: ctx })).reason, "ALREADY_CLOSED");
  state.v3EconomicMembers.push({ _id: "V3_MEMBER:v", domain: "V3", userId: "v", identityLevel: "MEMBER" });
  state.v3InitialMemberIdentities.push({ _id: "INITIAL_MEMBER:v", domain: "V3", userId: "v", memberId: "V3_MEMBER:v", type: "INITIAL_MEMBER", level: "MEMBER", effectiveAt: approvedAt });
  await assert.rejects(approveV3ManualGrant({ ...args, userId: "v" }), { code: "V3_GRANT_MONTH_CLOSED" });
  assert.strictEqual(state.v3EconomicMembers[0].identityLevel, "MEMBER");
  const grantId = state.v3ManualGradeGrants[0]._id;
  await assert.rejects(applyV3ManualGrant({ db, grantId, now: approvedAt, runtimeContext: ctx }), { code: "V3_GRANT_NOT_DUE" });
  const result = await applyV3ManualGrant({ db, grantId, now: monthStart("2026-11"), runtimeContext: ctx });
  assert.strictEqual(result.applied, true);
  assert.strictEqual(state.v3EconomicMembers[0].identityLevel, "PROVINCE");
  assert.strictEqual(state.v3GradeEvents[0].countsForCultivation, false);
  assert.strictEqual(state.v3GradeEvents[0].fromLevel, "MEMBER");
  assert.strictEqual(state.v3GradeEvents[0].effectiveAt.toISOString(), "2026-10-31T16:00:00.000Z");
  assert.strictEqual((await applyV3ManualGrant({ db, grantId, now: monthStart("2026-11"), runtimeContext: ctx })).reason, "ALREADY_PROCESSED");
  assert.strictEqual(state.v3GradeEvents.length, 1);
  assert.deepStrictEqual(state.wallets, [{ _id: "old", availableBalanceFen: 100 }]);
  await assert.rejects(approveV3ManualGrant({ ...args, targetLevel: "DISTRICT", effectiveMonth: "2026-12" }), { code: "V3_GRANT_NOT_AN_UPGRADE" });
  state.v3EconomicMembers[0].identityLevel = "MEMBER";
  const laterArgs = { ...args, targetLevel: "CITY", effectiveMonth: "2026-12" };
  const later = await approveV3ManualGrant(laterArgs);
  state.v3EconomicMembers[0].identityLevel = "PROVINCE";
  state.v3EconomicMembers[0].identityLevelSince = monthStart("2027-01");
  await assert.rejects(applyV3ManualGrant({ db, grantId: later.grant._id, now: monthStart("2027-01"), runtimeContext: ctx }), { code: "V3_GRANT_GRADE_HISTORY_OUT_OF_ORDER" });
  assert.strictEqual(state.v3ManualGradeGrants[1].status, "APPROVED");
  state.v3EconomicMembers[0].identityLevelSince = monthStart("2026-11");
  const superseded = await applyV3ManualGrant({ db, grantId: later.grant._id, now: monthStart("2026-12"), runtimeContext: ctx });
  assert.strictEqual(superseded.outcome, "SUPERSEDED");
  assert.strictEqual(state.v3EconomicMembers[0].identityLevel, "PROVINCE");
  assert.strictEqual(state.v3GradeEvents[1].countsForCultivation, false);
  console.log("V3 manual grant tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
