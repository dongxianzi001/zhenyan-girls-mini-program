const assert = require("assert");
const Module = require("module");
const { itemHash } = require("../../cloudfunctions/shared/v3-weekly-snapshot-stage");
const postedAt = new Date("2026-11-04T00:00:00Z"), receivedAt = new Date("2026-10-30T00:00:00Z");
const child = "V3_MEMBER:child", parent = "V3_MEMBER:parent", eventId = "ORDER_RECEIVED:o", week = "2026-11-04";
const rewardId = `V3_SIM_TEAM:${eventId}:${child}`, postedId = `V3_SIM_WEEK_POSTED:${rewardId}`;
const digest = "a".repeat(64), common = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true };
const item = { ...common, _id: `V3_SIM_WEEK_ITEM:${week}:0`, runId: `V3_SIM_WEEK:${week}`, index: 0, status: "PREPARING", rewardId, type: "TEAM", eventId, orderId: "o", beneficiaryMemberId: child, level: "CITY", amountFen: 101, ruleVersion: "V3_FINANCE_20261013_1", evidenceHash: "b".repeat(64) };
item.itemHash = itemHash(item, digest);
const rows = {
  v3SimulatedWeeklyPosted: [{ ...common, _id: postedId, runId: item.runId, itemId: item._id, itemHash: item.itemHash, rewardId, type: "TEAM", eventId, beneficiaryMemberId: child, amountFen: 101, status: "SIMULATED_POSTED", settlementDate: week, createdAt: postedAt }],
  v3SimulatedWeeklyRuns: [{ ...common, _id: item.runId, status: "SIMULATION_COMPLETE", snapshotVerified: true, settlementDate: week, snapshotDigest: digest, itemCount: 1, nextIndex: 1, itemHashes: [item.itemHash], completedAt: postedAt }],
  v3SimulatedWeeklyItems: [item],
  v3EconomicEvents: [{ _id: eventId, orderId: "o", domain: "V3", type: "ORDER_RECEIVED", baseline: "V3-BUSINESS-BASELINE-20261031-REV2", receivedAt, ancestorMemberIds: [child, parent] }],
  v3EconomicMembers: [{ _id: child, domain: "V3", referrerMemberId: parent }],
  v3ReferralRelations: [{ _id: `V3_RELATION:${child}`, domain: "V3", memberId: child, referrerMemberId: parent, boundAt: receivedAt }],
  v3SimulatedPeerRewards: []
};
let grades = ["CITY", "CITY"], writes = 0;
const db = { collection(name) { return { where({ _id }) { return { limit() { return { async get() { return { data: (rows[name] || []).filter((row) => row._id === _id) }; } }; } }; },
  add() { writes++; throw Error("unexpected write"); }, doc() { writes++; throw Error("unexpected write"); } }; } };
db.runTransaction = async (fn) => ({ result: await fn({ collection: db.collection }) });
const original = Module.prototype.require; let preview;
try { Module.prototype.require = function (name) {
  if (name === "./v3-grade-history") return { resolveV3GradesAt: async ({ memberIds, at, includeManualHistory }) => {
    assert.strictEqual(at.getTime(), postedAt.getTime()); assert.strictEqual(includeManualHistory, true);
    return memberIds.map((memberId, i) => ({ memberId, level: grades[i], source: "AUTO", effectiveAt: new Date("2026-10-01T00:00:00Z"), appliedManualEffectiveDates: [] }));
  } };
  return original.apply(this, arguments);
}; preview = require("../../cloudfunctions/shared/v3-simulated-peer-preview").previewSimulatedPeer; } finally { Module.prototype.require = original; }
async function main() {
  const args = { db, postedId, runtimeContext: { namespace: "zhenyan-test-d2grtc0azb3718b06" } };
  const result = await preview(args);
  assert.strictEqual(result.amountFen, 51); assert.strictEqual(result.beneficiaryMemberId, parent); assert.strictEqual(result.status, "PREVIEW_ONLY");
  assert.strictEqual(result.month, "2026-11"); assert.strictEqual(writes, 0);
  grades = ["CITY", "DISTRICT"]; assert.strictEqual((await preview(args)).eligible, false); grades = ["CITY", "CITY"];
  rows.v3SimulatedWeeklyPosted[0].amountFen++; await assert.rejects(preview(args), { code: "V3_PEER_SOURCE_INVALID" }); rows.v3SimulatedWeeklyPosted[0].amountFen--;
  item.amountFen = 0; item.itemHash = itemHash(item, digest);
  rows.v3SimulatedWeeklyPosted[0].amountFen = 0; rows.v3SimulatedWeeklyPosted[0].itemHash = item.itemHash;
  rows.v3SimulatedWeeklyRuns[0].itemHashes = [item.itemHash];
  const zero = await preview(args);
  assert.strictEqual(zero.eligible, false); assert.strictEqual(zero.reason, "ZERO_TEAM_AMOUNT");
  const { postSimulatedPeer } = require("../../cloudfunctions/shared/v3-simulated-peer-post");
  for (let i = 0; i < 2; i++) {
    const result = await postSimulatedPeer(args);
    assert.strictEqual(result.created, false); assert.strictEqual(result.reason, "ZERO_TEAM_AMOUNT");
  }
  assert.strictEqual(rows.v3SimulatedPeerRewards.length, 0);
  rows.v3SimulatedWeeklyPosted[0].amountFen = -1;
  await assert.rejects(preview(args), { code: "V3_PEER_SOURCE_INVALID" });
  rows.v3SimulatedWeeklyPosted[0].amountFen = 0;
  rows.v3ReferralRelations[0].boundAt = new Date(postedAt.getTime() + 1); await assert.rejects(preview(args), { code: "V3_PEER_RELATION_INVALID" });
  await assert.rejects(preview({ ...args, runtimeContext: { namespace: "wrong" } }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  assert.strictEqual(writes, 0); console.log("Simulated PEER preview checks source, relationship, grade and fund domain without writes");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
