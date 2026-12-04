// One authorized TEST month only; business collections are read-only here.
const cloud = require("wx-server-sdk");
const { isTestRuntime } = require("./_shared/test-runtime");
const { previewSimulatedNationalMonth } = require("./_shared/v3-national-simulated-preview");
const { postSimulatedNationalMonth } = require("./_shared/v3-national-simulated-post");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const real = cloud.database(), month = "2026-10";
const reads = new Set(["v3MonthlyPromotionControl", "v3ReceiptMonths", "v3EconomicEvents", "v3SimulatedNationalRuns"]);
function collection(scope, name) {
  if (!reads.has(name)) throw Error("PROBE_COLLECTION_FORBIDDEN");
  const original = scope.collection(name);
  if (name === "v3SimulatedNationalRuns") return original;
  return { where: (...args) => original.where(...args) };
}
const adapter = { command: real.command, serverDate: () => real.serverDate(), collection: (name) => collection(real, name),
  runTransaction: (fn) => real.runTransaction((tx) => fn({ collection: (name) => collection(tx, name) })) };
exports.main = async (event = {}, context = {}) => {
  if (!isTestRuntime(process.env, context) || event.Type !== "Timer" || !process.env.PROBE_TOKEN || event.Message !== process.env.PROBE_TOKEN) return { success: false, code: "PROBE_DENIED" };
  try {
    const preview = await previewSimulatedNationalMonth({ db: adapter, month, runtimeContext: context });
    if (preview.eventCount !== 0 || preview.salesFen !== 0 || preview.allocations.length !== 0 || preview.poolAFen !== 0 || preview.poolBFen !== 0) return { success: false, code: "PROBE_DATA_CHANGED" };
    const first = await postSimulatedNationalMonth({ db: adapter, month, runtimeContext: context });
    const second = await postSimulatedNationalMonth({ db: adapter, month, runtimeContext: context });
    return { success: true, firstCreated: first.created, secondCreated: second.created, eventCount: first.result.eventCount, salesFen: first.result.salesFen, fundDomain: first.result.fundDomain };
  } catch (error) { return { success: false, code: String(error.code || "PROBE_FAILED") }; }
};
