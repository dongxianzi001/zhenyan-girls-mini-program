const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
let page, resolveLate, calls = 0, networkFailure = false;
const app = { globalData: {} };
const modals = [];
const referral = {
  normalizeInviteCode: (value) => String(value || "").trim().toUpperCase(),
  acceptInvite: () => { calls++; return networkFailure ? Promise.reject(Object.assign(new Error("network"), { referralStage: "CALL_FUNCTION_FAILED" })) : new Promise((resolve) => { resolveLate = resolve; }); }
};
const context = {
  require: (name) => name === "../../services/referral" ? referral : {},
  Page: (value) => { page = value; },
  wx: { showModal: (options) => modals.push(options), showToast() {} },
  setTimeout: (callback) => setTimeout(callback, 5), clearTimeout,
  getApp: () => app, Promise, Date, Error, Object, Set, Array
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../miniprogram/pages/referral/index.js"), "utf8"), context);
page.setData = function (values) { Object.assign(this.data, values); };
page.data.info.canAcceptInvite = true;
page.data.inviteDialogVisible = true;
page.data.inviteCodeInput = "PARENT01";
async function main() {
  await page.submitInviteCode();
  assert.strictEqual(page.data.inviteSubmitting, false);
  assert.strictEqual(page.data.inviteDialogVisible, true);
  assert.strictEqual(page.data.inviteCodeInput, "PARENT01");
  assert.strictEqual(page.data.inviteCheckPending, true);
  assert.strictEqual(modals[0].title, "记录结果待确认");
  page.data.inviteCodeInput = "PARENT02";
  page.submitInviteCode();
  assert.strictEqual(calls, 1);
  assert.strictEqual(modals[1].title, "请先核对推荐关系");
  resolveLate({ candidate: { nickname: "late" } });
  await new Promise(setImmediate);
  assert.strictEqual(page.data.info.candidate, null);
  await page.submitInviteCode();
  assert.strictEqual(calls, 2);
  resolveLate({});
  await new Promise(setImmediate);
  networkFailure = true;
  page.data.inviteCheckPending = false;
  await page.submitInviteCode();
  assert.strictEqual(page.data.inviteCheckPending, true);
  assert.strictEqual(modals[modals.length - 1].title, "记录结果待确认");
  console.log("Referral timeout preserves input and ignores late UI success");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
