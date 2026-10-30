const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "../..");
function source(file) { return fs.readFileSync(path.join(root, file), "utf8"); }
function section(code, start, end) {
  const from = code.indexOf(start);
  const to = code.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `missing source section: ${start}`);
  return code.slice(from, to);
}

let passed = 0;
function test(name, run) {
  run();
  passed += 1;
  console.log(`PASS ${name}`);
}

const pageView = source("miniprogram/pages/referral/index.wxml");
const pageLogic = source("miniprogram/pages/referral/index.js");
const service = source("miniprogram/services/referral.js");
const referralApi = source("cloudfunctions/referralApi/index.js");
const acceptInvite = section(referralApi, "async function acceptInvite(params)", "async function getMyReferralInfo()");
const app = source("miniprogram/app.js");
const adminReferral = source("cloudfunctions/adminOrderApi/referral.js");
const seed = source("cloudfunctions/initTestEnvironment/lib/seed-data.js");

test("1 unbound user sees manual invite entry", () => {
  assert.match(pageView, /wx:if="\{\{info\.canAcceptInvite\}\}" class="manual-invite"/);
  assert.match(pageView, />填写邀请码<\/button>/);
});

test("2 bound user cannot see a modification entry", () => {
  assert.doesNotMatch(pageView, /wx:if="\{\{info\.referrer\}\}"[^>]*>填写邀请码/);
  assert.match(pageLogic, /if \(!this\.data\.info\.canAcceptInvite\)[\s\S]*this\.data\.info\.referrer \? "推荐关系已绑定，无法修改"/);
});

test("3 empty invite code is rejected before calling the service", () => {
  const submit = section(pageLogic, "submitInviteCode()", "stopPropagation() {}");
  assert.match(submit, /if \(!inviteCode\)/);
  assert.match(submit, /请输入邀请码/);
  assert.ok(submit.indexOf("if (!inviteCode)") < submit.indexOf("referralService.acceptInvite(inviteCode)"));
});

test("4 invalid invite code has a user-facing error", () => {
  assert.match(pageLogic, /REFERRAL_INVITE_INVALID: "邀请码无效，请核对后重试"/);
  assert.match(referralApi, /REFERRAL_INVITE_INVALID/);
});

test("5 self invitation remains blocked by referralApi", () => {
  assert.match(acceptInvite, /referrer\._id === currentUser\._id/);
  assert.match(acceptInvite, /REFERRAL_SELF_NOT_ALLOWED/);
});

test("6 valid invite writes the single candidate record", () => {
  assert.match(acceptInvite, /collection\(CANDIDATES\)/);
  assert.match(acceptInvite, /referrerUserId: referrer\._id/);
  assert.match(acceptInvite, /REFERRAL_CANDIDATE_DAYS/);
});

test("7 acceptInvite does not directly create a formal relation", () => {
  assert.doesNotMatch(acceptInvite, /collection\(RELATIONS\)/);
  assert.doesNotMatch(acceptInvite, /referrerUserId:\s*referrer\._id[\s\S]*collection\(USERS\).*update/);
});

test("8 formal binding remains in the paid order transaction", () => {
  assert.match(adminReferral, /bindReferralIfEligible/);
  assert.match(adminReferral, /referralRelations/);
  assert.match(source("cloudfunctions/adminOrderApi/index.js"), /confirmPayment/);
});

test("9 already-bound users are rejected by the service", () => {
  assert.match(acceptInvite, /currentUser\.referrerUserId/);
  assert.match(acceptInvite, /latestUser\.referrerUserId/);
  assert.match(acceptInvite, /REFERRAL_ALREADY_BOUND/);
});

test("10 manual share and QR entry use the same acceptInvite semantics", () => {
  assert.match(pageLogic, /referralService\.acceptInvite\(inviteCode\)/);
  assert.match(app, /referralService\.acceptInvite\(inviteCode\)/);
  assert.match(referralApi, /scene: `inviteCode=\$\{user\.inviteCode\}`/);
  assert.match(referralApi, /page: "pages\/home\/index"/);
});

test("11 TEST seed invite code is handled by the normal format", () => {
  assert.match(seed, /"TESTMEMB01"/);
  assert.equal(/^[A-Z0-9]{8,12}$/.test("TESTMEMB01"), true);
  assert.match(service, /trim\(\)\.toUpperCase\(\)/);
});

test("12 production invite flow has no TEST shortcut", () => {
  const productionFlow = referralApi + service + pageLogic + app;
  assert.doesNotMatch(productionFlow, /TESTMEMB01|TEST_USER_|seedNamespace/);
  assert.doesNotMatch(productionFlow, /testInvite|bypassInvite|forceReferrer/);
});

test("13 frontend hides manual entry when server eligibility is false", () => {
  assert.match(pageLogic, /canAcceptInvite: false/);
  assert.doesNotMatch(pageView, /wx:if="\{\{!info\.referrer\}\}" class="manual-invite"/);
});

test("14 closed unbound relationship has explicit user-facing copy", () => {
  assert.match(pageView, /wx:elif="\{\{!info\.canAcceptInvite\}\}"/);
  assert.match(pageView, /推荐关系确认期已结束/);
  assert.match(pageLogic, /INVITE_WINDOW_CLOSED: "您的推荐关系确认期已结束，无法再填写邀请码"/);
});

test("15 dialog uses viewport-safe border-box sizing", () => {
  const style = source("miniprogram/pages/referral/index.wxss");
  assert.match(style, /\.invite-dialog \{[^}]*box-sizing: border-box;[^}]*width: calc\(100vw - 64rpx\);[^}]*max-width: 620rpx;/);
});

test("16 dialog actions use flexible columns without overflow", () => {
  const style = source("miniprogram/pages/referral/index.wxss");
  assert.match(style, /\.invite-dialog-actions \{[^}]*display: flex;[^}]*gap: 24rpx;/);
  assert.match(style, /\.dialog-cancel, \.dialog-confirm \{[^}]*box-sizing: border-box;[^}]*width: auto;[^}]*min-width: 0;[^}]*flex: 1;/);
});

test("17 dialog contains no fixed button width negative margin or absolute controls", () => {
  const style = source("miniprogram/pages/referral/index.wxss");
  const controls = section(style, ".invite-dialog-actions", ".dialog-cancel {");
  assert.doesNotMatch(controls, /width:\s*\d+rpx|margin:\s*-/);
  assert.doesNotMatch(controls, /position:\s*absolute/);
});

test("18 referralApi computes and rechecks invite-window eligibility server-side", () => {
  assert.match(referralApi, /INVITE_WINDOW_CLOSED_ORDER_STATUSES/);
  assert.match(acceptInvite, /hasEffectivePaidBusiness\(db, currentUser\.openid\)/);
  assert.match(acceptInvite, /hasEffectivePaidBusiness\(transaction, latestUser\.openid\)/);
});

test("19 referral information exposes only the server-calculated eligibility", () => {
  const info = section(referralApi, "async function getMyReferralInfo()", "async function getMyInviteQrCode()");
  assert.match(info, /const canAcceptInvite =/);
  assert.match(info, /canAcceptInvite,/);
  assert.doesNotMatch(info, /params\.canAcceptInvite|event\.canAcceptInvite/);
});

console.log(`\n${passed}/19 manual invite flow tests passed.`);
