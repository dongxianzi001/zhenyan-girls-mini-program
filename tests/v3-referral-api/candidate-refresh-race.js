const assert = require("assert");
const Module = require("module");
let page, resolveInfo, rejectInfo, resolveInvite;
let submitted;
const service = {
  normalizeInviteCode: (value) => String(value || "").trim(),
  getMyReferralInfo: () => new Promise((resolve, reject) => { resolveInfo = resolve; rejectInfo = reject; }),
  verifyInvite: async () => ({ candidate: { referrerUserId: "inviter", nickname: "新推荐人", identityLevel: "CITY" } }),
  acceptInvite: (...args) => { submitted = args; return new Promise((resolve) => { resolveInvite = resolve; }); }
};
global.Page = (value) => { page = value; };
global.wx = { showModal() {}, removeStorageSync() {} };
global.getApp = () => ({ globalData: {} });
const original = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/referral") return service;
    if (name === "../../services/user") return { ensureCurrentUserReady: async () => ({}) };
    return original.apply(this, arguments);
  };
  require("../../miniprogram/pages/referral/index.js");
} finally { Module.prototype.require = original; }
page.setData = function (patch) { for (const [key, value] of Object.entries(patch)) { if (key === "info.candidate") this.data.info.candidate = value; else this.data[key] = value; } };
async function main() {
  page.data.info.canAcceptInvite = true;
  page.onInviteCodeInput({ detail: { value: "INVITE123" } });
  await page.verifyInviteCode();
  assert.equal(page.data.verifiedInvite.levelText, "市代");
  page.onInviteCodeInput({ detail: { value: "OTHER123" } });
  assert.equal(page.data.verifiedInvite, null);
  page.onInviteCodeInput({ detail: { value: "INVITE123" } });
  await page.verifyInviteCode();
  const old = page.loadReferralData();
  await Promise.resolve();
  page.submitInviteCode();
  await Promise.resolve();
  assert.deepStrictEqual(submitted, ["INVITE123", "inviter"]);
  resolveInvite({ candidate: { nickname: "新推荐人" } });
  await new Promise((resolve) => setImmediate(resolve));
  resolveInfo({ candidate: null, canAcceptInvite: true });
  await old;
  assert.strictEqual(page.data.info.candidate.nickname, "新推荐人");
  assert.strictEqual(page.data.loading, false);
  assert.strictEqual(page.loadingPromise, null);
  wx.removeStorageSync = () => { throw new Error("storage unavailable"); };
  const refresh = page.loadReferralData();
  await Promise.resolve();
  resolveInfo({ referrer: { nickname: "正式推荐人", boundAt: new Date() }, candidate: null });
  await refresh;
  assert.strictEqual(page.data.info.referrer.nickname, "正式推荐人");
  assert.strictEqual(page.data.error, "");
  const failedRefresh = page.loadReferralData({ silent: true });
  await Promise.resolve(); rejectInfo(new Error("网络中断")); await failedRefresh;
  assert.strictEqual(page.data.hasLoaded, true);
  assert.strictEqual(page.data.error, "网络中断");
  const view = require("fs").readFileSync(require("path").join(__dirname, "../../miniprogram/pages/referral/index.wxml"), "utf8");
  assert.ok(view.includes("推荐信息更新失败，显示的是上次结果"));
  console.log("Referral candidate survives stale refresh");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
