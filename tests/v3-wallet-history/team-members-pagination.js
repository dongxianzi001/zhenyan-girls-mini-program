const assert = require("assert");
const Module = require("module");
let page, requests = [];
global.Page = (definition) => { page = definition; };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/referral") return { getMyTeamDashboard: (params) => new Promise((resolve, reject) => requests.push({ params, resolve, reject })) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/team-members/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (values) { Object.assign(this.data, values); };
(async () => {
  const first = page.loadMembers(true);
  requests[0].resolve(require("../v3-team-dashboard/page-fixture").response(1, 2, true, [{ key: "one" }]));
  await first;
  const more = page.loadMembers(false);
  requests[1].reject(new Error("网络错误"));
  await more;
  assert.strictEqual(page.data.list.length, 1);
  assert.strictEqual(page.data.page, 1);
  assert.strictEqual(page.data.error, "");
  assert.strictEqual(page.data.moreError, "网络错误");
  const retry = page.retryMore();
  assert.strictEqual(requests[2].params.page, 2);
  requests[2].resolve(require("../v3-team-dashboard/page-fixture").response(2, 2, false, [{ key: "two" }]));
  await retry;
  assert.strictEqual(page.data.list.length, 2);
  assert.strictEqual(page.data.moreError, "");
  console.log("Team members preserve loaded rows and retry failed page");
})().catch((error) => { console.error(error); process.exitCode = 1; });
