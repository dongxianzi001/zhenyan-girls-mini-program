const assert = require("assert");
const Module = require("module");
let page; const requests = [];
global.Page = (value) => { page = value; };
global.wx = {};
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/wallet") return { getMySimulatedNationalReward: (month) => new Promise((resolve, reject) => requests.push({ month, resolve, reject })) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/wallet/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (value) { Object.assign(this.data, value); };
async function main() {
  const first = page.selectNationalMonth({ detail: { value: "2026-10" } });
  const second = page.selectNationalMonth({ detail: { value: "2026-11" } });
  requests[1].resolve({ month: "2026-11", status: "COMPLETE", poolAFen: 50, poolBFen: 33, totalFen: 83 });
  await second;
  requests[0].resolve({ month: "2026-10", status: "NO_ALLOCATION" });
  await first;
  assert.strictEqual(page.data.nationalResult.month, "2026-11");
  assert.strictEqual(page.data.nationalResult.totalYuan, "0.83");
  assert.strictEqual(page.data.nationalLoading, false);
  const failed = page.selectNationalMonth({ detail: { value: "2026-12" } });
  requests[2].reject(new Error("network")); await failed;
  assert.ok(page.data.nationalError);
  const retry = page.retryNationalMonth();
  assert.strictEqual(requests[3].month, "2026-12");
  requests[3].resolve({ month: "2026-12", status: "NO_ALLOCATION" });
  await retry;
  assert.strictEqual(page.data.nationalResult.status, "NO_ALLOCATION");
  assert.strictEqual(page.data.nationalError, "");
  console.log("National simulation ignores stale month responses");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
