const assert = require("assert"), Module = require("module"); let page; const pending = [];
global.Page = (p) => { page = p; }; global.wx = { setNavigationBarTitle() {} };
const original = Module.prototype.require;
try { Module.prototype.require = function(name) { if (name === "../../services/referral") return { getMyTeamDashboard: (args) => new Promise((resolve, reject) => pending.push({ args, resolve, reject })) }; return original.apply(this, arguments); }; require("../../miniprogram/pages/team-members/index.js"); } finally { Module.prototype.require = original; }
page.setData = function(v) { Object.assign(this.data, v); };
const response = (page, total, hasMore, key) => require("../v3-team-dashboard/page-fixture").response(page, total, hasMore, [{ key }]);
(async () => {
 page.onLoad({scope:"direct"}); page.onShow();
 pending[0].resolve(response(1, 2, true, "a")); await new Promise(r=>setImmediate(r));
 const more=page.loadMembers(false); page.onShow(); assert.strictEqual(pending.length,3);
 pending[2].resolve(response(1, 1, false, "new")); await new Promise(r=>setImmediate(r));
 pending[1].resolve(response(2, 2, false, "old")); await more;
 assert.deepStrictEqual(page.data.list.map(x=>x.key),["new"]); assert.strictEqual(page.data.loadingMore,false);
 assert.strictEqual(page.data.overview.counts.total, 1);
 console.log("Team return refresh ignores stale pagination");
})().catch(e=>{console.error(e);process.exitCode=1});
