const assert = require("assert");
const Module = require("module");
let page;
const requests = [];
global.Page = value => { page = value; };
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/referral") return { getMyV3Growth: () => new Promise((resolve, reject) => requests.push({resolve, reject})) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/growth-center/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(value) { Object.assign(this.data, value); };
const row = (level, amount) => ({ identityLevel:level,lifetimePerformanceFen:amount,directCount:1,processedQualifiedDirectCount:1 });
async function main() {
  page.onLoad(); page.onShow();
  assert.strictEqual(requests.length,1);
  page.onShow();
  assert.strictEqual(requests.length,2);
  requests[1].resolve(row("DISTRICT",10000000));
  await new Promise(resolve=>setImmediate(resolve));
  requests[0].resolve(row("MEMBER",0));
  await new Promise(resolve=>setImmediate(resolve));
  assert.strictEqual(page.data.identityText,"区代");
  assert.strictEqual(page.data.lifetimeYuan,"100000.00");
  page.onShow(); requests[2].reject(new Error("网络故障"));
  await new Promise(resolve=>setImmediate(resolve));
  assert.strictEqual(page.data.error,"网络故障");
  console.log("Growth page refreshes on return and ignores stale responses");
}
main().catch(error=>{console.error(error);process.exitCode=1;});
