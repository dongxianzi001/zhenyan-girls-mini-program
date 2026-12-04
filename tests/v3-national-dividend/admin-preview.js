const assert = require("assert"), Module = require("module");
const { createHash } = require("node:crypto");
const { allocateNationalDividend } = require("../../cloudfunctions/shared/v3-national-dividend");
const { nationalSimulationDigest } = require("../../cloudfunctions/shared/v3-national-simulated-proof");
let admin = false, calls = 0, salesCalls = 0;
let stored;
const db = { collection(name) {
  assert.strictEqual(name, "v3SimulatedNationalRuns");
  return { where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: stored?._id === _id ? [stored] : [] }) }) }) };
} };
const original = Module.prototype.require;
let api;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db };
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: admin, identity: { uid: "admin" } }) };
    if (name === "./_shared/v3-national-sales-preview") return { previewNationalSales: async ({ month, runtimeContext }) => {
      salesCalls++; assert.strictEqual(runtimeContext.namespace, "zhenyan-test-d2grtc0azb3718b06");
      return { month, salesFen: 45000, fundDomain: "TEST_SIMULATION", status: "SALES_PREVIEW_ONLY" };
    } };
    if (name === "./_shared/v3-national-simulated-preview") return { previewSimulatedNationalMonth: async ({ month, runtimeContext }) => {
      calls++; assert.strictEqual(runtimeContext.namespace, "zhenyan-test-d2grtc0azb3718b06");
      return { month, fundDomain: "TEST_SIMULATION", allocations: [] };
    } };
    return original.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminRewardApi/index.js");
} finally { Module.prototype.require = original; }
async function main() {
  const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" }, request = { action: "previewV3NationalSimulation", month: "2026-10", fundDomain: "FORMAL" };
  assert.strictEqual((await api.main(request, ctx)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual((await api.main({ ...request, action: "previewV3NationalSales" }, ctx)).code, "ADMIN_FORBIDDEN");
  assert.strictEqual(calls, 0);
  admin = true;
  assert.strictEqual((await api.main(request, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  const result = await api.main(request, ctx);
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.data.fundDomain, "TEST_SIMULATION");
  assert.strictEqual(calls, 1);
  const sales = await api.main({ ...request, action: "previewV3NationalSales" }, ctx);
  assert.strictEqual(sales.data.status, "SALES_PREVIEW_ONLY");
  assert.strictEqual(sales.data.fundDomain, "TEST_SIMULATION");
  assert.strictEqual(salesCalls, 1);
  const original = { month: request.month, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true,
    eventCount: 0, salesFen: 0, members: [], ...allocateNationalDividend(0, []) };
  stored = { _id: `V3_SIM_NATIONAL:${request.month}`, month: request.month, domain: "V3", fundDomain: "TEST_SIMULATION",
    isTestData: true, status: "SIMULATION_COMPLETE", digest: createHash("sha256").update(JSON.stringify(original)).digest("hex"),
    result: Object.fromEntries(Object.entries(original).reverse()) };
  const get = { ...request, action: "getV3NationalSimulation" };
  assert.deepStrictEqual((await api.main(get, ctx)).data.result, original);
  stored.result.poolAFen = 1;
  stored.digest = nationalSimulationDigest(stored.result);
  assert.strictEqual((await api.main(get, ctx)).code, "V3_N_POST_INCONSISTENT");
  console.log("V3 national preview admin guard tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
