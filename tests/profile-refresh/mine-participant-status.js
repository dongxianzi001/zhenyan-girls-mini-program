const assert = require("assert");
const Module = require("module");
let page, dashboardStatus, bootstrapStatus = "ACTIVE", accountStatus = "active", dashboardFails = false;
const messages = [];
const bootstrap = () => ({ user: { status: accountStatus, participantStatus: bootstrapStatus } });
const mocks = {
  "../../services/user": { ensureCurrentUserReady: async () => bootstrap() },
  "../../services/admin": { getAdminStatus: async () => ({ isAdmin: false }) },
  "../../services/business-data-source": {
    getUiPreviewState: () => ({ enabled: false }),
    getMyDashboard: async () => {
      if (dashboardFails) throw new Error("offline");
      return { profile: { participantStatus: dashboardStatus } };
    }
  },
  "../../services/referral": { getMyV3Growth: async () => null }
};
global.Page = (value) => { page = value; };
global.wx = { showToast: (value) => messages.push(value.title), navigateTo: () => { throw new Error("inactive navigation allowed"); } };
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) { return mocks[name] || originalRequire.apply(this, arguments); };
  require("../../miniprogram/pages/mine/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (values) { Object.assign(this.data, values); };

(async () => {
  dashboardStatus = "INACTIVE";
  await page.loadMineData();
  assert.strictEqual(page.data.isInactive, false, "legacy participation status must not determine V3 identity");
  accountStatus = "disabled";
  await page.loadMineData();
  assert.strictEqual(page.data.isInactive, true);
  page.navigate({ currentTarget: { dataset: { activeRequired: true, url: "/pages/referral/index" } } });
  assert(messages.includes("当前账号已退出经营体系"));
  accountStatus = "active";
  bootstrapStatus = "INACTIVE";
  dashboardStatus = "ACTIVE";
  await page.loadMineData();
  assert.strictEqual(page.data.isInactive, false);
  dashboardFails = true;
  await page.loadMineData();
  assert.strictEqual(page.data.isInactive, false, "legacy status remains isolated when dashboard is unavailable");
  console.log("Mine V3 does not import legacy participation status");
})().catch((error) => { console.error(error); process.exitCode = 1; });
