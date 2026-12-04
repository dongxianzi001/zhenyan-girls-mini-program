const assert = require("assert");
const Module = require("module");
let page;
global.Page = (definition) => { page = definition; };
const originals = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/user") return { ensureCurrentUserReady: async () => ({ user: { status: "active" } }) };
    if (name === "../../services/admin") return { getAdminStatus: () => new Promise(() => {}) };
    if (name === "../../services/business-data-source") return { getUiPreviewState: () => ({ enabled: false }), getMyDashboard: async () => ({ profile: { nickname: "会员" } }) };
    if (name === "../../services/referral") return { getMyV3Growth: async () => ({ identityLevel: "MEMBER", lifetimePerformanceFen: 100, processedQualifiedDirectCount: 0, directCount: 0 }) };
    if (name === "../../utils/timeout") return { withTimeout: (promise) => originals.call(this, name).withTimeout(promise, 5) };
    return originals.apply(this, arguments);
  };
  require("../../miniprogram/pages/mine/index.js");
} finally { Module.prototype.require = originals; }
page.setData = function (values) { Object.assign(this.data, values); };
async function main() {
  await page.loadMineData();
  assert.strictEqual(page.data.initialLoading, false);
  assert.strictEqual(page.data.dashboardAvailable, true);
  assert.strictEqual(page.data.isAdmin, false);
  assert.strictEqual(page.data.profile.nickname, "会员");
  assert.strictEqual(page.data.v3Growth.lifetimeText, "1.00");
  console.log("Mine page remains usable when admin status stalls");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
