// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("crypto");
const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { previewSimulatedPeer } = require("./v3-simulated-peer-preview");

function fail(code) { throw Object.assign(new Error(code), { code }); }

// This ledger is exclusively for TEST demonstration and never credits a wallet.
async function postSimulatedPeer({ db, postedId, runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  if (typeof postedId !== "string" || !postedId.startsWith("V3_SIM_WEEK_POSTED:V3_SIM_TEAM:") || postedId.length > 500) fail("V3_PEER_SOURCE_INVALID");
  const id = `V3_SIM_PEER:${createHash("sha256").update(postedId).digest("hex")}`;
  const execute = async (tx) => {
    const scopedDb = { collection: (name) => tx.collection(name), command: db.command };
    const preview = await previewSimulatedPeer({ db: scopedDb, postedId, runtimeContext });
    const rows = await tx.collection("v3SimulatedPeerRewards").where({ _id: id }).limit(1).get();
    const existing = rows.data[0];
    if (!preview.eligible) {
      if (existing) fail("V3_PEER_POST_INCONSISTENT");
      return { created: false, eligible: false, reason: preview.reason };
    }
    const data = { _id: id, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
      status: "SIMULATED_POSTED", type: "PEER", sourceTeamId: postedId, beneficiaryMemberId: preview.beneficiaryMemberId,
      subordinateMemberId: preview.subordinateMemberId, level: preview.level, month: preview.month,
      amountFen: preview.amountFen, ruleVersion: preview.ruleVersion };
    if (existing) {
      if (Object.keys(data).some((key) => existing[key] !== data[key])) fail("V3_PEER_POST_INCONSISTENT");
      return { created: false, eligible: true, reward: data };
    }
    await tx.collection("v3SimulatedPeerRewards").add({ data: Object.assign({}, data, { createdAt: db.serverDate() }) });
    return { created: true, eligible: true, reward: data };
  };
  let result;
  try { result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-peer-post" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    result = await runTransactionWithRetry(db, execute, { step: "v3-simulated-peer-post-recheck" });
  }
  return result && result.result !== undefined ? result.result : result;
}
module.exports = { postSimulatedPeer };
