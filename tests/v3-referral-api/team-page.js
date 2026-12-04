const assert = require("assert");
const Module = require("module");
let page;
global.Page = (definition) => { page = definition; };
let copied, detailUrl;
global.wx = { setNavigationBarTitle() {}, setClipboardData: ({ data }) => { copied = data; },
  navigateTo: ({ url }) => { detailUrl = url; } };
let requested;
const { response } = require("../v3-team-dashboard/page-fixture");
const referral = { getMyTeamDashboard: async input => { requested = input; return response(1, 1, false, [{ key: "u" }], 3); } };
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) { return name === "../../services/referral" ? referral : original.apply(this, arguments); };
  require("../../miniprogram/pages/team-members/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (values) { Object.assign(this.data, values); };
page.onLoad({ scope: "team" });
setImmediate(() => {
  try {
    assert.strictEqual(requested.scope, "all");
    assert.strictEqual(page.data.list[0].identityText, "普通会员");
    assert.deepStrictEqual(page.data.overview.counts, { total: 4, direct: 1, indirect: 3, newMembers: 0, pending: 0 });
    page.copyInviteCode();
    assert.strictEqual(copied, "MEMBER12");
    assert.strictEqual(page.onShareAppMessage().path, "/pages/referral/index?inviteCode=MEMBER12");
    page.openDetail({ currentTarget: { dataset: { key: "u" } } });
    assert.strictEqual(detailUrl, "/pages/v3-team-member-detail/index?memberKey=u");
    console.log("V3 team page tests passed");
  } catch (error) { console.error(error); process.exitCode = 1; }
});
