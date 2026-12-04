const assert = require("assert");
const Module = require("module");
const { createHash } = require("crypto");
const { itemHash } = require("../../cloudfunctions/shared/v3-weekly-snapshot-stage");
const { allocateNationalDividend } = require("../../cloudfunctions/shared/v3-national-dividend");
const { nationalSimulationDigest } = require("../../cloudfunctions/shared/v3-national-simulated-proof");
const members = [{ memberId: "V3_MEMBER:u", level: "CITY", monthlyPerformanceFen: 5000000 },
  { memberId: "V3_MEMBER:other", level: "PROVINCE", monthlyPerformanceFen: 10000000 }];
const national = { month: "2026-10", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventCount: 1,
  salesFen: 15000000, members, ...allocateNationalDividend(15000000, members) };
const rows = {
  users: [{ _id: "u", openid: "openid" }],
  v3SimulatedDirectRewards: [], v3SimulatedDirectSources: [], v3SimulatedTeamRewards: [], v3SimulatedMarketSources: [],
  v3SimulatedWeeklyPosted: [
    { _id: "one", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "SIMULATED_POSTED", beneficiaryMemberId: "V3_MEMBER:u", type: "DIRECT", amountFen: 300, settlementDate: "2026-11-11", runId: "V3_SIM_WEEK:2026-11-11", privateField: "secret" },
    { _id: "two", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "SIMULATED_POSTED", beneficiaryMemberId: "V3_MEMBER:u", type: "TEAM", amountFen: 100, settlementDate: "2026-11-18", runId: "V3_SIM_WEEK:2026-11-18" },
    { _id: "three", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "SIMULATED_POSTED", beneficiaryMemberId: "V3_MEMBER:u", type: "TEAM", amountFen: 100, settlementDate: "2026-11-25", runId: "V3_SIM_WEEK:2026-11-25" },
    { _id: "other", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "SIMULATED_POSTED", beneficiaryMemberId: "V3_MEMBER:other", amountFen: 900 },
    { _id: "formal", domain: "V3", fundDomain: "FORMAL", isTestData: false, status: "SIMULATED_POSTED", beneficiaryMemberId: "V3_MEMBER:u", amountFen: 900 }
  ],
  v3SimulatedWeeklyRuns: [
    { _id: "V3_SIM_WEEK:2026-11-11", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, settlementDate: "2026-11-11", status: "SIMULATION_COMPLETE", snapshotVerified: true, itemCount: 1, nextIndex: 1, completedAt: new Date() },
    { _id: "V3_SIM_WEEK:2026-11-18", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, settlementDate: "2026-11-18", status: "VERIFIED", snapshotVerified: true, itemCount: 2, nextIndex: 1 },
    { _id: "V3_SIM_WEEK:2026-11-25", domain: "V3", fundDomain: "FORMAL", isTestData: false, settlementDate: "2026-11-25", status: "SIMULATION_COMPLETE", snapshotVerified: true, itemCount: 1, nextIndex: 1, completedAt: new Date() }
  ],
  v3SimulatedNationalRuns: [{ _id: "V3_SIM_NATIONAL:2026-10", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "SIMULATION_COMPLETE", month: "2026-10", result: national, digest: createHash("sha256").update(JSON.stringify(national)).digest("hex") }],
  v3SimulatedPeerRewards: [
    { _id: "peer-own", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "SIMULATED_POSTED", type: "PEER", beneficiaryMemberId: "V3_MEMBER:u", amountFen: 51, month: "2026-11", privateField: "secret" },
    { _id: "peer-other", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, status: "SIMULATED_POSTED", type: "PEER", beneficiaryMemberId: "V3_MEMBER:other", amountFen: 900 },
    { _id: "peer-formal", domain: "V3", fundDomain: "FORMAL", isTestData: false, status: "SIMULATED_POSTED", type: "PEER", beneficiaryMemberId: "V3_MEMBER:u", amountFen: 900 }
  ]
};
function addRewardSource(item, settlementDate, teamBaseFen) {
  const reward = { ...item, _id: item.rewardId, status: "PENDING_WEEKLY_SETTLEMENT", settlementDate };
  if (item.type === "DIRECT") {
    rows.v3SimulatedDirectRewards.push(reward);
    rows.v3SimulatedDirectSources.push({ ...reward });
  } else {
    rows.v3SimulatedTeamRewards.push(reward);
    rows.v3SimulatedMarketSources.push({ ...reward, _id: `V3_SIM_MARKETS:${item.eventId}`, amountFen: teamBaseFen,
      week: settlementDate, weeklyStatus: "READY", teamRewardsRequired: true, recipients: [{ memberId: item.beneficiaryMemberId, level: item.level }] });
  }
}
rows.v3SimulatedWeeklyItems = rows.v3SimulatedWeeklyRuns.slice(0, 2).map((run, index) => {
  const row = rows.v3SimulatedWeeklyPosted[index];
  const { domain, fundDomain, isTestData, runId, type, amountFen, beneficiaryMemberId } = row;
  const eventId = `ORDER_RECEIVED:order-${index}`;
  const rewardId = type === "DIRECT" ? `V3_SIM_DIRECT:${eventId}` : `V3_SIM_TEAM:${eventId}:${beneficiaryMemberId}`;
  const item = { _id: `V3_SIM_WEEK_ITEM:${run.settlementDate}:0`, domain, fundDomain, isTestData, runId, type, amountFen,
    beneficiaryMemberId, index: 0, eventId, orderId: `order-${index}`, rewardId, evidenceHash: "b".repeat(64),
    level: type === "TEAM" ? "CITY" : null, ruleVersion: "V3_FINANCE_20261013_1" };
  run.snapshotDigest = "a".repeat(64);
  item.itemHash = itemHash(item, run.snapshotDigest);
  run.itemHashes = run.itemCount === 1 ? [item.itemHash] : [item.itemHash, "c".repeat(64)];
  Object.assign(row, { _id: `V3_SIM_WEEK_POSTED:${rewardId}`, itemId: item._id, rewardId, eventId: item.eventId, itemHash: item.itemHash });
  addRewardSource(item, run.settlementDate, 2000);
  return item;
});
let writes = 0;
const db = { command: { in: (values) => ({ values }) }, collection(name) {
  let filter = {}, offset = 0, size = Infinity;
  const matched = () => rows[name].filter((row) => Object.entries(filter).every(([key, value]) => value && value.values ? value.values.includes(row[key]) : row[key] === value));
  const q = { where(value) { filter = value; return q; }, limit(value) { size = value; return q; }, skip(value) { offset = value; return q; }, orderBy() { return q; },
    async get() { return { data: matched().slice(offset, offset + size) }; }, async count() { return { total: matched().length }; },
    update() { writes++; throw Error("unexpected write"); } };
  return q;
} };
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: "openid" }) };
let peerProof;
const original = Module.prototype.require;
let api;
try { Module.prototype.require = function (name) {
  if (name === "wx-server-sdk") return cloud;
  if (name === "./_shared/v3-simulated-peer-preview") return { previewSimulatedPeer: async () => peerProof };
  return original.apply(this, arguments);
}; api = require("../../cloudfunctions/walletApi/index.js"); }
finally { Module.prototype.require = original; }
async function main() {
  const input = { action: "getMySimulatedRewards", beneficiaryMemberId: "V3_MEMBER:other", fundDomain: "FORMAL", pageSize: 1000 };
  assert.strictEqual((await api.main(input, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  const result = await api.main(input, { namespace: "zhenyan-test-d2grtc0azb3718b06" });
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.total, 3);
  assert.deepStrictEqual(result.data.list.map((item) => item.simulationStatus), ["COMPLETE", "PROCESSING", "UNVERIFIED"]);
  assert.strictEqual(result.data.pageSize, 50);
  assert.match(result.data.list[0]._id, /^[a-f0-9]{64}$/);
  assert.strictEqual(result.data.list[0].privateField, undefined);
  rows.v3SimulatedWeeklyPosted[0].amountFen++;
  assert.strictEqual((await api.main(input, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).data.list[0].simulationStatus, "UNVERIFIED");
  rows.v3SimulatedWeeklyPosted[0].amountFen--;
  const combinedItem = rows.v3SimulatedWeeklyItems.shift();
  assert.strictEqual((await api.main(input, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).data.list[0].simulationStatus, "UNVERIFIED");
  rows.v3SimulatedWeeklyItems.unshift(combinedItem);
  rows.v3SimulatedDirectWeeklyRuns = [{ _id: "V3_SIM_DIRECT_WEEK:2026-12-02", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
    settlementDate: "2026-12-02", status: "SIMULATION_COMPLETE", snapshotVerified: true, itemCount: 1, nextIndex: 1, completedAt: new Date(), snapshotDigest: "a".repeat(64) }];
  const directItem = { _id: "V3_SIM_DIRECT_WEEK_ITEM:2026-12-02:0", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
    runId: "V3_SIM_DIRECT_WEEK:2026-12-02", index: 0, type: "DIRECT", rewardId: "V3_SIM_DIRECT:ORDER_RECEIVED:order", eventId: "ORDER_RECEIVED:order", orderId: "order",
    beneficiaryMemberId: "V3_MEMBER:u", amountFen: 200, level: null, ruleVersion: "V3_FINANCE_20261013_1", evidenceHash: "b".repeat(64) };
  directItem.itemHash = itemHash(directItem, rows.v3SimulatedDirectWeeklyRuns[0].snapshotDigest);
  rows.v3SimulatedDirectWeeklyRuns[0].itemHashes = [directItem.itemHash];
  rows.v3SimulatedDirectWeeklyItems = [directItem];
  addRewardSource(directItem, "2026-12-02");
  rows.v3SimulatedWeeklyPosted.push({ _id: `V3_SIM_WEEK_POSTED:${directItem.rewardId}`, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
    status: "SIMULATED_POSTED", beneficiaryMemberId: "V3_MEMBER:u", type: "DIRECT", amountFen: 200,
    settlementDate: "2026-12-02", runId: directItem.runId, itemId: directItem._id, rewardId: directItem.rewardId, eventId: directItem.eventId, itemHash: directItem.itemHash });
  rows.v3SimulatedWeeklyPosted.push({ _id: "team-forged", domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
    status: "SIMULATED_POSTED", beneficiaryMemberId: "V3_MEMBER:u", type: "TEAM", amountFen: 200,
    settlementDate: "2026-12-02", runId: "V3_SIM_DIRECT_WEEK:2026-12-02" });
  const separated = await api.main(input, { namespace: "zhenyan-test-d2grtc0azb3718b06" });
  assert.deepStrictEqual(separated.data.list.slice(-2).map((item) => item.simulationStatus), ["COMPLETE", "UNVERIFIED"]);
  directItem.amountFen++;
  assert.strictEqual((await api.main(input, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).data.list.at(-2).simulationStatus, "UNVERIFIED");
  directItem.amountFen--;
  const teamEvent = "ORDER_RECEIVED:o", teamWeek = "2026-12-09", teamRunId = `V3_SIM_TEAM_EVENT:${teamWeek}:${teamEvent}`;
  const teamItem = { _id: `${teamRunId}:0`, runId: teamRunId, index: 0, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
    status: "PREPARING", type: "TEAM", rewardId: `V3_SIM_TEAM:${teamEvent}:V3_MEMBER:u`, eventId: teamEvent, orderId: "o",
    beneficiaryMemberId: "V3_MEMBER:u", amountFen: 2250, level: "CITY", ruleVersion: "V3_FINANCE_20261013_1", evidenceHash: "b".repeat(64) };
  teamItem.itemHash = itemHash(teamItem, "c".repeat(64));
  const at = new Date("2026-12-09T00:00:00Z");
  rows.v3SimulatedTeamEventRuns = [{ _id: teamRunId, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, settlementDate: teamWeek,
    eventId: teamEvent, status: "SIMULATION_COMPLETE", snapshotVerified: true, itemCount: 1, nextIndex: 1, completedAt: at,
    eventDigest: "c".repeat(64), itemHashes: [teamItem.itemHash] }];
  rows.v3SimulatedTeamEventItems = [teamItem];
  addRewardSource(teamItem, teamWeek, 45000);
  rows.v3SimulatedWeeklyPosted.push({ _id: `V3_SIM_WEEK_POSTED:${teamItem.rewardId}`, domain: "V3", fundDomain: "TEST_SIMULATION",
    isTestData: true, status: "SIMULATED_POSTED", beneficiaryMemberId: "V3_MEMBER:u", type: "TEAM", amountFen: 2250,
    settlementDate: teamWeek, runId: teamRunId, itemId: teamItem._id, rewardId: teamItem.rewardId, eventId: teamEvent,
    itemHash: teamItem.itemHash, createdAt: at });
  assert.strictEqual((await api.main(input, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).data.list.at(-1).simulationStatus, "COMPLETE");
  teamItem.amountFen++;
  assert.strictEqual((await api.main(input, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).data.list.at(-1).simulationStatus, "UNVERIFIED");
  teamItem.amountFen--;
  const teamMarket = rows.v3SimulatedMarketSources.at(-1);
  teamMarket.recipients[0].level = "DISTRICT";
  assert.strictEqual((await api.main(input, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).data.list.at(-1).simulationStatus, "UNVERIFIED");
  teamMarket.recipients[0].level = "CITY";
  const peer = await api.main({ ...input, action: "getMySimulatedPeerRewards" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" });
  assert.strictEqual(peer.data.total, 1);
  assert.strictEqual(peer.data.list[0].amountFen, 51);
  assert.strictEqual(peer.data.list[0].sourceStatus, "UNVERIFIED");
  assert.strictEqual(peer.data.list[0].privateField, undefined);
  const sourceTeamId = "V3_SIM_WEEK_POSTED:V3_SIM_TEAM:event:V3_MEMBER:child";
  peerProof = { eligible: true, sourceTeamId, beneficiaryMemberId: "V3_MEMBER:u", subordinateMemberId: "V3_MEMBER:child",
    level: "CITY", month: "2026-11", amountFen: 51, ruleVersion: "V3_FINANCE_20261013_1" };
  Object.assign(rows.v3SimulatedPeerRewards[0], { _id: `V3_SIM_PEER:${createHash("sha256").update(sourceTeamId).digest("hex")}`,
    sourceTeamId, subordinateMemberId: peerProof.subordinateMemberId, level: peerProof.level, ruleVersion: peerProof.ruleVersion });
  assert.strictEqual((await api.main({ ...input, action: "getMySimulatedPeerRewards" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).data.list[0].sourceStatus, "VERIFIED");
  rows.v3SimulatedPeerRewards[0].amountFen++;
  assert.strictEqual((await api.main({ ...input, action: "getMySimulatedPeerRewards" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).data.list[0].sourceStatus, "UNVERIFIED");
  if (!process.argv.includes("--weekly-only")) await verifyNational(input);
  assert.strictEqual(writes, 0);
  rows.users.push({ _id: "duplicate", openid: "openid" });
  assert.strictEqual((await api.main(input, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).code, "USER_IDENTITY_AMBIGUOUS");
  console.log("Wallet simulation: own TEST records only, no balance mutation");
}
async function verifyNational(input) {
  const nationalOwn = await api.main({ ...input, action: "getMySimulatedNationalReward", month: "2026-10" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" });
  assert.deepStrictEqual(nationalOwn.data, { month: "2026-10", status: "COMPLETE", poolAFen: 75000, poolBFen: 50000, totalFen: 125000 });
  assert.strictEqual((await api.main({ action: "getMySimulatedNationalReward", month: "2026-13" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).code, "INVALID_MONTH");
  national.allocations[0].poolBFen++; national.allocations[0].totalFen++;
  national.allocations[1].poolBFen--; national.allocations[1].totalFen--;
  rows.v3SimulatedNationalRuns[0].digest = nationalSimulationDigest(national);
  assert.strictEqual((await api.main({ action: "getMySimulatedNationalReward", month: "2026-10" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" })).code, "V3_N_POST_INCONSISTENT");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
