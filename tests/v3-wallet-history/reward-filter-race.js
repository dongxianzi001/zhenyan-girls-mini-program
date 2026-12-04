const assert = require("assert");
const Module = require("module");
let page; const requests = [];
global.Page = value => { page = value; };
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/business") return { listMyRewards: params => new Promise((resolve, reject) => requests.push({ params, resolve, reject })) };
    if (name === "../../services/wallet" || name === "../../services/referral") return {};
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/rewards/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(value) { Object.assign(this.data, value); };
async function main() {
  const old = page.loadRewards(true);
  page.selectTab({currentTarget:{dataset:{value:"TEAM_REWARD"}}});
  assert.strictEqual(requests[1].params.rewardType,"TEAM_REWARD");
  requests[1].resolve({list:[{_id:"new",amountFen:100}],page:1,hasMore:true});
  await new Promise(resolve=>setImmediate(resolve));
  requests[0].resolve({list:[{_id:"old",amountFen:500}],page:1,hasMore:false});
  await old;
  assert.strictEqual(page.data.list[0]._id,"new");
  const next = page.loadRewards(false);
  page.selectTab({currentTarget:{dataset:{value:"DIRECT_REWARD"}}});
  requests[3].resolve({list:[{_id:"direct",amountFen:200}],page:1,hasMore:false});
  await new Promise(resolve=>setImmediate(resolve));
  requests[2].reject(new Error("old request failed"));
  await next;
  assert.strictEqual(page.data.list[0]._id,"direct");
  assert.strictEqual(page.data.error,"");
  console.log("Historical reward filters ignore stale pages and errors");
}
main().catch(error=>{console.error(error);process.exitCode=1;});
