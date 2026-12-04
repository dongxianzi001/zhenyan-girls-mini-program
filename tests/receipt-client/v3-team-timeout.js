const assert = require("assert");
const Module = require("module");
let definition, shouldTimeout = true;
global.Page = (value) => { definition = value; };
const service = {
  getMyTeamDashboard: async () => require("../v3-team-dashboard/page-fixture").response(1, 0, false, []),
  getMyV3TeamMember: async () => ({ member: { identityLevel: "MEMBER", depth: 1 } }),
  listMyV3ReceivedTeamOrders: async () => ({ list: [], page: 1, hasMore: false })
};
const original = Module.prototype.require;
function load(file) {
  try {
    Module.prototype.require = function(name) {
      if (name === "../../services/referral") return service;
      if (name === "../../utils/timeout") return { withTimeout: (request, ms) => {
        assert.strictEqual(ms, 12000);
        return shouldTimeout ? Promise.reject(new Error("请求超时，请重试")) : request;
      } };
      return original.apply(this, arguments);
    };
    require(file);
  } finally { Module.prototype.require = original; }
  const page = { ...definition, data: structuredClone(definition.data) };
  page.setData = (patch) => Object.assign(page.data, patch);
  return page;
}

(async () => {
  const members = load("../../miniprogram/pages/team-members/index.js");
  await members.loadMembers(true);
  assert.match(members.data.error, /超时/);
  assert.strictEqual(members.data.loading, false);
  shouldTimeout = false;
  await members.retry();
  assert.strictEqual(members.data.error, "");

  const detail = load("../../miniprogram/pages/v3-team-member-detail/index.js");
  detail.targetUserId = "member";
  shouldTimeout = true;
  await detail.loadDetail();
  assert.match(detail.data.error, /超时/);
  shouldTimeout = false;
  await detail.retry();
  assert.strictEqual(detail.data.member.identityText, "普通会员");

  const orders = load("../../miniprogram/pages/v3-team-orders/index.js");
  shouldTimeout = true;
  await orders.loadOrders(true);
  assert.match(orders.data.error, /超时/);
  assert.strictEqual(orders.pending, null);
  shouldTimeout = false;
  await orders.retry();
  assert.strictEqual(orders.data.error, "");
  console.log("V3 team pages recover from timed out reads");
})().catch((error) => { console.error(error); process.exitCode = 1; });
