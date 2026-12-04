const assert = require("assert");
const Module = require("module");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const source = "V3_SIM_WEEK_POSTED:V3_SIM_TEAM:ORDER_RECEIVED:o:V3_MEMBER:child";
let eligible = true, rows = [], writes = 0, previewCalls = 0;
const preview = { eligible: true, sourceTeamId: source, beneficiaryMemberId: "V3_MEMBER:parent", subordinateMemberId: "V3_MEMBER:child", level: "CITY", month: "2026-11", amountFen: 51, ruleVersion: "V3_FINANCE_20261013_1" };
const db = {
  command: {}, serverDate: () => new Date("2026-11-10T00:00:00Z"),
  async runTransaction(fn) {
    return fn({ collection(name) {
      assert.strictEqual(name, "v3SimulatedPeerRewards");
      return {
        where({ _id }) { return { limit() { return { async get() { return { data: rows.filter((row) => row._id === _id) }; } }; } }; },
        async add({ data }) { writes++; rows.push(data); }
      };
    } });
  }
};
const original = Module.prototype.require; let post;
try {
  Module.prototype.require = function (name) {
    if (name === "./v3-simulated-peer-preview") return { previewSimulatedPeer: async () => { previewCalls++; return eligible ? preview : { eligible: false, reason: "NOT_SAME_AGENT_LEVEL" }; } };
    return original.apply(this, arguments);
  };
  post = require("../../cloudfunctions/shared/v3-simulated-peer-post").postSimulatedPeer;
} finally { Module.prototype.require = original; }
async function main() {
  await assert.rejects(post({ db, postedId: source, runtimeContext: { namespace: "wrong" } }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  assert.strictEqual(previewCalls, 0);
  const first = await post({ db, postedId: source, runtimeContext: ctx });
  assert.strictEqual(first.created, true);
  assert.strictEqual(first.reward.fundDomain, "TEST_SIMULATION");
  assert.strictEqual(first.reward.isTestData, true);
  assert.strictEqual(first.reward.amountFen, 51);
  assert.strictEqual((await post({ db, postedId: source, runtimeContext: ctx })).created, false);
  assert.strictEqual(writes, 1);
  rows[0].amountFen++;
  await assert.rejects(post({ db, postedId: source, runtimeContext: ctx }), { code: "V3_PEER_POST_INCONSISTENT" });
  rows = []; eligible = false;
  assert.strictEqual((await post({ db, postedId: source, runtimeContext: ctx })).eligible, false);
  assert.strictEqual(writes, 1);
  console.log("Simulated PEER posting is idempotent and never touches a wallet");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
