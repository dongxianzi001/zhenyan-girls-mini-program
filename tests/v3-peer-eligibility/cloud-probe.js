// TEST-only probe: source fixtures and grade history are in memory; only the
// explicitly mapped probe collection uses the real CloudBase transaction.
const cloud = require("wx-server-sdk");
const Module = require("module");
const { itemHash } = require("./_shared/v3-weekly-snapshot-stage");
const { isTestRuntime } = require("./_shared/test-runtime");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const real = cloud.database();
const collectionName = "v3PeerTransactionProbe20261111";
const child = "V3_MEMBER:probe_child", parent = "V3_MEMBER:probe_parent", week = "2026-11-04", eventId = "ORDER_RECEIVED:probe_order";
const rewardId = `V3_SIM_TEAM:${eventId}:${child}`, postedId = `V3_SIM_WEEK_POSTED:${rewardId}`;
const postedAt = new Date("2026-11-04T00:00:00Z"), receivedAt = new Date("2026-10-30T00:00:00Z"), digest = "a".repeat(64);
const common = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true };
const item = { ...common, _id: `V3_SIM_WEEK_ITEM:${week}:0`, runId: `V3_SIM_WEEK:${week}`, index: 0, status: "PREPARING", rewardId, type: "TEAM", eventId, orderId: "probe_order", beneficiaryMemberId: child, level: "CITY", amountFen: 101, ruleVersion: "V3_FINANCE_20261013_1", evidenceHash: "b".repeat(64) };
item.itemHash = itemHash(item, digest);
const fixtures = {
  v3SimulatedWeeklyPosted: [{ ...common, _id: postedId, runId: item.runId, itemId: item._id, itemHash: item.itemHash, rewardId, type: "TEAM", eventId, beneficiaryMemberId: child, amountFen: 101, status: "SIMULATED_POSTED", settlementDate: week, createdAt: postedAt }],
  v3SimulatedWeeklyRuns: [{ ...common, _id: item.runId, status: "SIMULATION_COMPLETE", snapshotVerified: true, settlementDate: week, snapshotDigest: digest, itemCount: 1, nextIndex: 1, itemHashes: [item.itemHash], completedAt: postedAt }],
  v3SimulatedWeeklyItems: [item],
  v3EconomicEvents: [{ _id: eventId, orderId: "probe_order", domain: "V3", type: "ORDER_RECEIVED", baseline: "V3-BUSINESS-BASELINE-20261031-REV2", receivedAt, ancestorMemberIds: [child, parent] }],
  v3EconomicMembers: [{ _id: child, domain: "V3", referrerMemberId: parent }],
  v3ReferralRelations: [{ _id: `V3_RELATION:${child}`, domain: "V3", memberId: child, referrerMemberId: parent, boundAt: receivedAt }]
};
const original = Module._load;
let post;
try {
  Module._load = function (request, parentModule, isMain) {
    if (request === "./v3-grade-history") return { resolveV3GradesAt: async ({ memberIds }) => memberIds.map((memberId) => ({ memberId, level: "CITY", source: "AUTO", effectiveAt: new Date("2026-10-01T00:00:00Z"), appliedManualEffectiveDates: [] })) };
    return original.apply(this, arguments);
  };
  post = require("./_shared/v3-simulated-peer-post").postSimulatedPeer;
} finally { Module._load = original; }
const adapter = {
  command: real.command, serverDate: () => real.serverDate(),
  runTransaction: (fn) => real.runTransaction((tx) => fn({ collection(name) {
    if (name === "v3SimulatedPeerRewards") return tx.collection(collectionName);
    if (!Object.hasOwn(fixtures, name)) throw Error("PROBE_COLLECTION_FORBIDDEN");
    return { where({ _id }) { return { limit() { return { async get() { return { data: fixtures[name].filter((row) => row._id === _id) }; } }; } }; } };
  } }))
};
exports.main = async (event = {}, context = {}) => {
  if (!isTestRuntime(process.env, context) || event.Type !== "Timer" || !process.env.PROBE_TOKEN || event.Message !== process.env.PROBE_TOKEN) return { success: false, code: "PROBE_DENIED" };
  try {
    const first = await post({ db: adapter, postedId, runtimeContext: context });
    const second = await post({ db: adapter, postedId, runtimeContext: context });
    return { success: true, firstCreated: first.created, secondCreated: second.created, amountFen: first.reward.amountFen, fundDomain: first.reward.fundDomain };
  } catch (error) { return { success: false, code: String(error.code || "PROBE_FAILED") }; }
};
