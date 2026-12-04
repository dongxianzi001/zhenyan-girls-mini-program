const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  FORMAL_MINIMUM_WITHDRAW_FEN,
  settlementRuleView,
  withdrawEntryText,
  validateWithdrawAmount,
  createWithdrawClientRequestId,
  settlementNumber
} = require("../../miniprogram/utils/withdrawal");

const ROOT = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
let passed = 0;
function test(name, run) { run(); passed += 1; console.log(`PASS ${name}`); }

const enabled = { enabled: true, minimumAmountFen: 10000, maximumAmountFen: 50000 };

test("1 disabled rules render an explicit static explanation", () => {
  assert.equal(withdrawEntryText(50000, { enabled: false, minimumAmountFen: 10000 }), "提现申请暂未开放");
  const views = read("miniprogram/pages/rewards/index.wxml") + read("miniprogram/pages/wallet/index.wxml");
  assert.match(views, /wx:if="\{\{!summary\.canApply\}\}">\{\{summary\.eligibilityMessage\}\}/);
  assert.doesNotMatch(views, /disabled="{{!(?:summary\.withdrawEnabled|rules\.enabled)}}"/);
});

test("2 zero balance has a static explanation and no eligibility", () => {
  const view = settlementRuleView(0, enabled);
  assert.equal(view.canApply, false);
  assert.equal(view.zeroBalance, true);
  assert.equal(view.minimumAmountFen, 10000);
  assert.equal(withdrawEntryText(0, enabled), "当前暂无可提现余额");
});

test("3 balance below minimum shows amount and exact shortfall", () => {
  const view = settlementRuleView(5000, enabled);
  assert.equal(view.availableYuan, "50.00");
  assert.equal(view.shortfallYuan, "50.00");
  assert.equal(view.canApply, false);
  assert.match(withdrawEntryText(5000, enabled), /还差 ¥50\.00/);
});

test("4 balances at or above 100 yuan are eligible", () => {
  assert.equal(FORMAL_MINIMUM_WITHDRAW_FEN, 10000);
  assert.equal(settlementRuleView(10000, enabled).canApply, true);
  assert.equal(settlementRuleView(20000, enabled).canApply, true);
  assert.equal(withdrawEntryText(10000, enabled), "申请提现");
});

test("5 amount must be positive integer fen", () => {
  assert.equal(validateWithdrawAmount(0, 50000, enabled), "请输入正确的申请金额");
  assert.equal(validateWithdrawAmount(100.5, 50000, enabled), "请输入正确的申请金额");
});

test("6 99.99 yuan is rejected and 100 yuan passes", () => {
  assert.match(validateWithdrawAmount(9999, 50000, enabled), /不能低于 ¥100\.00/);
  assert.equal(validateWithdrawAmount(10000, 50000, enabled), "");
});
test("7 maximum amount is enforced", () => assert.match(validateWithdrawAmount(50001, 100000, enabled), /不能超过/));
test("8 available amount is enforced", () => assert.match(validateWithdrawAmount(20000, 19999, enabled), /可提现余额/));
test("9 valid amount above minimum passes", () => assert.equal(validateWithdrawAmount(20000, 50000, enabled), ""));
test("10 no configured maximum means available balance is the effective maximum", () => {
  const view = settlementRuleView(20000, { enabled: true, minimumAmountFen: 10000, maximumAmountFen: 0 });
  assert.equal(view.effectiveMaximumFen, 20000);
  assert.match(view.maximumRuleText, /可提现余额/);
});

test("11 client request id is deterministic for one submission and server-compatible", () => {
  const first = createWithdrawClientRequestId(1720000000000, 0.25);
  const repeated = createWithdrawClientRequestId(1720000000000, 0.25);
  assert.equal(first, repeated);
  assert.match(first, /^[A-Za-z0-9_-]{8,50}$/);
});

test("12 application page retains one request id and asks for confirmation", () => {
  const logic = read("miniprogram/pages/withdraw/index.js");
  assert.match(logic, /clientRequestId: createWithdrawClientRequestId\(\)/);
  assert.match(logic, /const clientRequestId = this\.data\.clientRequestId/);
  assert.match(logic, /setStorageSync\(this\.pendingKey, clientRequestId\)/);
  assert.match(logic, /title: "确认提现申请"/);
  assert.doesNotMatch(logic, /clientRequestId:\s*`\$\{Date\.now\(\)\}/);
});

test("13 application page shows confirmed timing without inventing pending policies", () => {
  const view = read("miniprogram/pages/withdraw/index.wxml");
  assert.match(view, /3 个工作日内完成审核及人工打款/);
  assert.match(view, /单笔最低金额<\/text><text>¥\{\{minimumYuan\}\}/);
  assert.doesNotMatch(view, /细节待确认|模拟奖励/);
  assert.doesNotMatch(view, /1–2 个工作日|0–2 个工作日|平台不收取结算手续费|每日申请次数/);
});

test("14 formal wallet keeps application navigation visible independently of submission eligibility", () => {
  const view = read("miniprogram/pages/rewards/index.wxml");
  assert.match(view, /<\/block>\s*<view wx:if="\{\{formalMode\}\}" class="hero-actions">\s*<button class="withdraw-button" bindtap="openWithdraw">申请提现<\/button>/);
  const form = read("miniprogram/pages/withdraw/index.wxml");
  assert.match(form, /wx:if="\{\{formalMode \|\| rules\.canApply\}\}" class="form-card">\s*<view class="field"><text>申请金额（元）<\/text><input type="digit" value="\{\{amountYuan\}\}" placeholder="请输入申请金额" bindinput="inputAmount" \/><\/view>\s*<\/view>/);
  assert.match(form, /<view wx:if="\{\{formalMode \|\| rules\.canApply\}\}" class="form-card">\s*<block wx:if="\{\{rules\.canApply\}\}">[^]*?<\/block>\s*<button class="submit-button" loading="\{\{submitting\}\}" disabled="\{\{submitting \|\| submitted \|\| bankBusy \|\| editingBank\}\}" bindtap="submit">提交提现申请<\/button>/);
  assert.match(view, /当前暂无可申请结算奖励/);
  assert.match(view, /距离最低结算金额/);
  assert.doesNotMatch(view, /wx:if="\{\{summary\.withdrawEnabled\}\}"[^>]*bindtap="openWithdraw"/);
});

test("15 settlement records expose number application time completion time and reject reason", () => {
  const view = read("miniprogram/pages/wallet/index.wxml");
  ["申请编号", "申请时间", "完成时间", "驳回原因", "暂无提现申请", "钱包明细"].forEach((label) => assert.match(view, new RegExp(label)));
  const logic = read("miniprogram/pages/wallet/index.js");
  assert.match(logic, /PENDING: "待审核"/); assert.match(logic, /UNDER_REVIEW: "审核中"/);
  assert.match(logic, /PAID: "已打款"/); assert.match(logic, /APPROVED: "审核通过"/); assert.match(logic, /PAYING: "打款中"/);
  assert.match(logic, /PAYMENT_FAILED: "打款失败待核对"/); assert.match(logic, /RETURNED: "已核实未扣款，已解冻"/); assert.match(logic, /REJECTED: "已驳回"/); assert.match(logic, /CANCELLED: "已取消"/);
  assert.equal(settlementNumber("WITHDRAW:INTERNAL_USER:wd_abc_12345"), "WD_ABC_12345");
  assert.ok(!settlementNumber("WITHDRAW:INTERNAL_USER:wd_abc_12345").includes("INTERNAL_USER"));
});

console.log(`Settlement UI tests: ${passed}/15 PASS`);
