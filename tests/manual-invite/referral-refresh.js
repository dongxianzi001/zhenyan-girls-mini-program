const assert = require("assert");
const Module = require("module");
let page, resolveInfo, acceptCalls = 0, modalCount = 0;
const app = { globalData: { v3ManualInviteRequests: new Set() } };
global.getApp = () => app;
global.Page = (value) => { page = value; };
global.wx = { showModal() { modalCount++; }, removeStorageSync() {} };
const referral = {
  getMyReferralInfo: () => new Promise((resolve) => { resolveInfo = resolve; }),
  acceptInvite: () => { acceptCalls++; },
  normalizeInviteCode: (value) => String(value || "").trim().toUpperCase()
};
const original = Module.prototype.require;
try {
  Module.prototype.require = function(name) {
    if (name === "../../services/referral") return referral;
    if (name === "../../services/user") return { ensureCurrentUserReady: async () => ({}) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/referral/index.js");
} finally { Module.prototype.require = original; }
page.setData = function(patch) { Object.assign(this.data, patch); };

async function refresh(info, during) {
  const request = page.loadReferralData();
  await Promise.resolve();
  if (during) during();
  resolveInfo(info);
  await request;
}

(async () => {
  page.data.inviteCheckPending = true;
  page.data.info.canAcceptInvite = true;
  page.data.inviteCodeInput = "TESTCODE01";
  page.submitInviteCode();
  assert.equal(acceptCalls, 0);
  assert.equal(modalCount, 1);
  const pending = {};
  app.globalData.v3ManualInviteRequests.add(pending);
  await refresh({ canAcceptInvite: true }, () => app.globalData.v3ManualInviteRequests.delete(pending));
  assert.equal(page.data.inviteCheckPending, true, "a request pending when refresh began needs another refresh");
  await refresh({ canAcceptInvite: true, candidate: { nickname: "伙伴" } });
  assert.equal(page.data.inviteCheckPending, false);
  assert.equal(page.data.info.candidate.nickname, "伙伴");
  page.data.inviteCheckPending = true;
  await refresh({ canAcceptInvite: true }, () => app.globalData.v3ManualInviteRequests.add(pending));
  assert.equal(page.data.inviteCheckPending, true, "a new pending request prevents clearing the warning");
  app.globalData.v3ManualInviteRequests.delete(pending);
  await refresh({ canAcceptInvite: true }, () => { app.globalData.v3ManualInviteRevision = 1; });
  assert.equal(page.data.inviteCheckPending, true, "a request started and completed during refresh requires another refresh");
  page.data.info.inviteCode = "OWNCODE123";
  assert.equal(page.onShareAppMessage().path, "/pages/referral/index?inviteCode=OWNCODE123");
  let finishSharedInvite;
  app.acceptInviteFromOptions = ({ query }) => {
    assert.equal(query.inviteCode, "FRIEND123");
    return new Promise((resolve) => { finishSharedInvite = resolve; });
  };
  resolveInfo = undefined;
  page.onLoad({ inviteCode: "friend123" });
  const sharedRefresh = page.loadReferralData();
  await Promise.resolve();
  assert.equal(resolveInfo, undefined, "referral page must wait for the invite before reading its status");
  finishSharedInvite({ candidate: { nickname: "好友" } });
  await new Promise((resolve) => setImmediate(resolve));
  resolveInfo({ canAcceptInvite: true, candidate: { nickname: "好友" } });
  await sharedRefresh;
  assert.equal(page.data.info.candidate.nickname, "好友");
  console.log("PASS referral uncertain result requires a fresh check after requests settle");
})().catch((error) => { console.error(error); process.exitCode = 1; });
