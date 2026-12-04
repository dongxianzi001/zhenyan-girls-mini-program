const assert = require("assert");
const Module = require("module");
const { allocateNationalDividend } = require("../../cloudfunctions/shared/v3-national-dividend");
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" }, month = "2026-11";
const fence = { _id: `V3_RECEIPT_MONTH:${month}`, domain: "V3", month, status: "CLOSED", revision: 1, closedAt: new Date("2026-12-01T00:00:00Z") };
let sales = 10099, records = [], writes = 0;
const db = { serverDate: () => new Date(), async runTransaction(fn) { return fn(this); }, collection(name) {
  if (!["v3ReceiptMonths", "v3SimulatedNationalRuns"].includes(name)) throw Error("unexpected collection");
  return {
    where({ _id }) { return { limit() { return { async get() { return { data: (name === "v3ReceiptMonths" ? [fence] : records).filter((x) => x._id === _id) }; } }; } }; },
    async add({ data }) { writes++; records.push(data); }
  };
} };
const original = Module.prototype.require; let post;
try {
  Module.prototype.require = function (name) {
    if (name === "./v3-national-simulated-preview") return { previewSimulatedNationalMonth: async () => ({ month, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventCount: 1,
      salesFen: sales, members: [], ...allocateNationalDividend(sales, []) }) };
    return original.apply(this, arguments);
  };
  post = require("../../cloudfunctions/shared/v3-national-simulated-post").postSimulatedNationalMonth;
} finally { Module.prototype.require = original; }
async function main() {
  await assert.rejects(post({ db, month, runtimeContext: { namespace: "wrong" } }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  const first = await post({ db, month, runtimeContext: ctx });
  assert.strictEqual(first.created, true);
  assert.strictEqual(first.result.fundDomain, "TEST_SIMULATION");
  records[0].result = Object.fromEntries(Object.entries(records[0].result).reverse());
  assert.strictEqual((await post({ db, month, runtimeContext: ctx })).created, false);
  assert.strictEqual(writes, 1);
  sales++;
  await assert.rejects(post({ db, month, runtimeContext: ctx }), { code: "V3_N_POST_INCONSISTENT" });
  sales--; fence.revision++;
  await assert.rejects(post({ db, month, runtimeContext: ctx }), { code: "V3_N_MONTH_NOT_FENCED" });
  assert.strictEqual(writes, 1);
  console.log("National simulation records are isolated, idempotent and fenced");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
