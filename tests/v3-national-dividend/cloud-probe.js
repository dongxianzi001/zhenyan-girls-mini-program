// TEST probe: fence and sales inputs are synthetic, only the mapped collection
// uses the CloudBase transaction; no business collection or wallet is touched.
const cloud = require("wx-server-sdk");
const Module = require("module");
const { isTestRuntime } = require("./_shared/test-runtime");
const { allocateNationalDividend } = require("./_shared/v3-national-dividend");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const real = cloud.database(), month = "2026-10", collectionName = "v3NationalTransactionProbe20261111";
const fence = { _id: `V3_RECEIPT_MONTH:${month}`, domain: "V3", month, status: "CLOSED", revision: 1, closedAt: new Date("2026-11-01T00:00:00Z") };
const salesFen = 10099, members = [{ memberId: "V3_MEMBER:probe_a", level: "CITY", monthlyPerformanceFen: 5000000 }, { memberId: "V3_MEMBER:probe_b", level: "PROVINCE", monthlyPerformanceFen: 10000000 }];
const original = Module._load; let post;
try {
  Module._load = function (request, parent, isMain) {
    if (request === "./v3-national-simulated-preview") return { previewSimulatedNationalMonth: async () => ({ month, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventCount: 1, salesFen, members, ...allocateNationalDividend(salesFen, members) }) };
    return original.apply(this, arguments);
  };
  post = require("./_shared/v3-national-simulated-post").postSimulatedNationalMonth;
} finally { Module._load = original; }
function collection(tx, name) {
  if (name === "v3SimulatedNationalRuns") return tx.collection(collectionName);
  if (name !== "v3ReceiptMonths") throw Error("PROBE_COLLECTION_FORBIDDEN");
  return { where({ _id }) { return { limit() { return { async get() { return { data: _id === fence._id ? [fence] : [] }; } }; } }; } };
}
const adapter = { serverDate: () => real.serverDate(), collection: (name) => collection(real, name), runTransaction: (fn) => real.runTransaction((tx) => fn({ collection: (name) => collection(tx, name) })) };
exports.main = async (event = {}, context = {}) => {
  if (!isTestRuntime(process.env, context) || event.Type !== "Timer" || !process.env.PROBE_TOKEN || event.Message !== process.env.PROBE_TOKEN) return { success: false, code: "PROBE_DENIED" };
  try {
    const first = await post({ db: adapter, month, runtimeContext: context });
    const second = await post({ db: adapter, month, runtimeContext: context });
    return { success: true, firstCreated: first.created, secondCreated: second.created, poolAFen: first.result.poolAFen, poolBFen: first.result.poolBFen, allocations: first.result.allocations.length, fundDomain: first.result.fundDomain };
  } catch (error) { return { success: false, code: String(error.code || "PROBE_FAILED") }; }
};
