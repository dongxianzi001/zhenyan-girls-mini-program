// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isTestRuntime } = require("./test-runtime");
const { runTransactionWithRetry } = require("./transaction-retry");
const { previewSimulatedNationalMonth } = require("./v3-national-simulated-preview");
const { nationalSimulationDigest, validSimulatedNationalRun } = require("./v3-national-simulated-proof");

function fail(code) { throw Object.assign(new Error(code), { code }); }
async function find(db, name, id) { return (await db.collection(name).where({ _id: id }).limit(1).get()).data[0] || null; }
async function postSimulatedNationalMonth({ db, month, runtimeContext = {} }) {
  if (!isTestRuntime(process.env, runtimeContext)) fail("TEST_ENVIRONMENT_REQUIRED");
  const result = await previewSimulatedNationalMonth({ db, month, runtimeContext });
  const fence = await find(db, "v3ReceiptMonths", `V3_RECEIPT_MONTH:${month}`);
  if (!fence || fence.domain !== "V3" || fence.month !== month || fence.status !== "CLOSED"
    || !Number.isSafeInteger(fence.revision) || fence.revision !== result.eventCount
    || !(fence.closedAt instanceof Date) || !Number.isFinite(fence.closedAt.getTime())) fail("V3_N_MONTH_NOT_FENCED");
  const digest = nationalSimulationDigest(result);
  const id = `V3_SIM_NATIONAL:${month}`;
  const execute = async (tx) => {
    const current = await find(tx, "v3ReceiptMonths", `V3_RECEIPT_MONTH:${month}`);
    if (!current || current.domain !== "V3" || current.month !== month || current.status !== "CLOSED"
      || current.revision !== fence.revision || !(current.closedAt instanceof Date)
      || current.closedAt.getTime() !== fence.closedAt.getTime()) fail("V3_N_FENCE_CHANGED");
    const existing = await find(tx, "v3SimulatedNationalRuns", id);
    if (existing) {
      if (existing.digest !== digest || !validSimulatedNationalRun(existing, month)) fail("V3_N_POST_INCONSISTENT");
      return { created: false, result: existing.result };
    }
    await tx.collection("v3SimulatedNationalRuns").add({ data: { _id: id, domain: "V3", fundDomain: "TEST_SIMULATION",
      isTestData: true, status: "SIMULATION_COMPLETE", month, digest, result, createdAt: db.serverDate() } });
    return { created: true, result };
  };
  let posted;
  try { posted = await runTransactionWithRetry(db, execute, { step: "v3-simulated-national-post" }); }
  catch (error) {
    if (!/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    posted = await runTransactionWithRetry(db, execute, { step: "v3-simulated-national-post-recheck" });
  }
  return posted && posted.result !== undefined && !Object.hasOwn(posted, "created") ? posted.result : posted;
}
module.exports = { postSimulatedNationalMonth };
