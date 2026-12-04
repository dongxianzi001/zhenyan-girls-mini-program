const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  maskPhone,
  maskNickname,
  getQuarterProgress,
  getPermanentGrowth,
  buildRewardSummary,
  summarizeTeamOrders
} = require("../../cloudfunctions/shared/business-center");
const { DEFAULT_AGENT_QUALIFICATION_RULES } = require("../../cloudfunctions/shared/agent-level");
const { getOrderStatusMeta } = require("../../miniprogram/config/order");
const { fenToReadableCurrency, fenToCompactCurrency } = require("../../miniprogram/utils/money");
const previewConfig = require("../../miniprogram/config/ui-preview");
const businessApiService = require("../../miniprogram/services/business");
const businessDataSource = require("../../miniprogram/services/business-data-source");
const { createBusinessPreview, buildMembers, buildOrders, filterMembers } = require("../../miniprogram/dev-fixtures/business-preview");

let passed = 0;
function test(name, run) { run(); passed += 1; console.log(`PASS ${name}`); }
function source(file) { return fs.readFileSync(path.join(__dirname, "../..", file), "utf8"); }

test("1 MEMBER dashboard has district quarter target", () => {
  const result = getQuarterProgress({ identityLevel: "MEMBER" }, { periodKey: "2026-Q3", downlinePerformanceFen: 0, settlementLevel: "MEMBER" });
  assert.equal(result.nextLevel, "DISTRICT"); assert.equal(result.nextThresholdFen, 10000000);
});
test("2 CITY quarter progress uses real performance input", () => {
  const result = getQuarterProgress({ identityLevel: "CITY" }, { downlinePerformanceFen: 18652000, settlementLevel: "DISTRICT" });
  assert.equal(result.performanceFen, 18652000); assert.equal(result.nextLevel, "CITY"); assert.equal(result.completionPercent, 62);
});
test("3 PROVINCE can reach highest settlement level", () => {
  const result = getQuarterProgress({ identityLevel: "PROVINCE" }, { downlinePerformanceFen: 100000000, settlementLevel: "PROVINCE" });
  assert.equal(result.highestReached, true); assert.equal(result.nextLevel, "");
});
test("4 identityLevel and settlementLevel stay separate", () => {
  const result = getQuarterProgress({ identityLevel: "PROVINCE" }, { downlinePerformanceFen: 32000000, settlementLevel: "CITY" });
  assert.equal(result.identityLevel, "PROVINCE"); assert.equal(result.settlementLevel, "CITY");
});
test("5 empty reward ledger returns safe zero summary", () => assert.deepStrictEqual(buildRewardSummary([], "MEMBER"), { pendingAmountFen: 0, settledAmountFen: 0, categories: [{ rewardType: "DIRECT_REWARD", pendingAmountFen: 0, settledAmountFen: 0 }] }));
test("6 CITY sees eligible city umbrella category", () => assert.ok(buildRewardSummary([], "CITY").categories.some((item) => item.rewardType === "CITY_UMBRELLA_REWARD")));
test("7 PROVINCE does not inherit CITY umbrella category", () => {
  const types = buildRewardSummary([], "PROVINCE").categories.map((item) => item.rewardType);
  assert.ok(types.includes("PROVINCE_UMBRELLA_REWARD")); assert.ok(!types.includes("CITY_UMBRELLA_REWARD"));
});
test("8 phone is masked", () => assert.equal(maskPhone("13812344308"), "138****4308"));
test("9 team order nickname is masked", () => assert.equal(maskNickname("王小美"), "王**"));
test("10 PAID amount is not performance", () => {
  const rows = [{ _id: "P", status: "PAID", payAmountFen: 999900, createdAt: "2026-08-28T01:00:00Z" }];
  const result = summarizeTeamOrders(rows, {}, new Date("2026-08-28T02:00:00Z"));
  assert.equal(result.today.orderAmountFen, 999900); assert.equal(result.today.performanceFen, 0);
});
test("11 RECEIVED performance comes only from performanceRecords", () => {
  const rows = [{ _id: "R", status: "RECEIVED", payAmountFen: 999900, createdAt: "2026-08-28T01:00:00Z" }];
  const result = summarizeTeamOrders(rows, { R: { performanceFen: 888800 } }, new Date("2026-08-28T02:00:00Z"));
  assert.equal(result.today.performanceFen, 888800);
});
test("12 refunded order amount is excluded", () => {
  const rows = [{ _id: "X", status: "REFUNDED", payAmountFen: 999900, createdAt: "2026-08-28T01:00:00Z" }];
  assert.equal(summarizeTeamOrders(rows, {}, new Date("2026-08-28T02:00:00Z")).today.orderAmountFen, 0);
});
test("13 MEMBER permanent growth uses nine qualified direct members", () => { const growth = getPermanentGrowth({ identityLevel: "MEMBER", cumulativeUpgradeQualifiedDirectMemberCount: 8, cumulativeUpgradeDirectValidOrderCount: 17 }, DEFAULT_AGENT_QUALIFICATION_RULES); assert.equal(growth.metrics[0].key, "QUALIFIED_DIRECT_MEMBER"); assert.equal(growth.metrics[0].value, 8); assert.equal(growth.metrics[0].target, 9); assert.equal(growth.directEligibleOrderCount, 17); });
test("13a V3 growth distinguishes bound members from qualified buyers", () => { const growth = source("miniprogram/pages/growth-center/index.wxml"); const logic = source("miniprogram/pages/growth-center/index.js"); assert.match(growth, /已绑定直属会员/); assert.match(growth, /已处理合格直属购买人/); assert.match(logic, /processedQualifiedDirectCount/); });
test("14 MEMBER permanent growth keeps 100k performance rule", () => assert.equal(getPermanentGrowth({ identityLevel: "MEMBER" }, DEFAULT_AGENT_QUALIFICATION_RULES).metrics[1].target, 10000000));
test("15 DISTRICT permanent growth keeps 1m rule", () => assert.equal(getPermanentGrowth({ identityLevel: "DISTRICT" }, DEFAULT_AGENT_QUALIFICATION_RULES).metrics[0].target, 100000000));
test("16 CITY permanent growth keeps 3 direct CITY rule", () => assert.equal(getPermanentGrowth({ identityLevel: "CITY" }, DEFAULT_AGENT_QUALIFICATION_RULES).metrics[0].target, 3));
test("17 payment review has natural Chinese status", () => assert.equal(getOrderStatusMeta("PAYMENT_REVIEW").label, "付款审核中"));
test("18 refund states have natural Chinese status", () => { assert.equal(getOrderStatusMeta("REFUND_REVIEW").label, "退款审核中"); assert.equal(getOrderStatusMeta("REFUND_PENDING").label, "退款处理中"); });
test("19 dashboard determines user from shared trusted login context", () => { const code = source("cloudfunctions/businessApi/index.js"); assert.match(code, /resolveWechatOpenId\(cloud, business\)/); assert.match(code, /assertWechatUserIdentity/); assert.doesNotMatch(code, /params\.userId/); });
test("20 team data is collected server-side with pagination cap", () => { const code = source("cloudfunctions/businessApi/index.js"); assert.match(code, /collectDescendants/); assert.match(code, /MAX_PAGE_SIZE/); assert.match(code, /MAX_TEAM_MEMBERS/); });
test("21 frontend does not calculate V2.1 cash rewards", () => { const code = source("miniprogram/pages/mine/index.js") + source("miniprogram/pages/rewards/index.js"); assert.doesNotMatch(code, /0\.2|0\.3|0\.5|CITY_UMBRELLA.*20/); });
test("22 V3 referral and team use explicit entry and unavailable state", () => { const code = source("miniprogram/pages/mine/index.wxml"); assert.match(code, /查看推荐人和绑定状态/); assert.match(code, /data-url="\/pages\/referral\/index"/); assert.match(code, /团队数据暂不可用/); assert.match(code, /已绑定直属成员/); });
test("23 INACTIVE member remains visible as history", () => { const code = source("miniprogram/pages/team-members/index.wxml"); assert.match(code, /已退出/); assert.match(code, /is-inactive/); });
test("24 dashboard has safe missing-wallet defaults", () => { const code = source("cloudfunctions/businessApi/index.js"); assert.match(code, /availableBalanceFen: asNumber\(wallet && wallet\.availableBalanceFen\)/); });
test("25 business center exposes only read actions", () => { const code = source("cloudfunctions/businessApi/index.js"); assert.match(code, /getMyDashboard/); assert.match(code, /listMyTeamOrders/); assert.doesNotMatch(code, /updateReward|setIdentityLevel|bindReferrer/); });
test("26 team order page distinguishes amount and performance without technical fields", () => { const code = source("miniprogram/pages/team-orders/index.wxml"); assert.match(code, /订单金额/); assert.match(code, /有效业绩记录/); assert.doesNotMatch(code, /performanceRecords/); });
test("27 key pages define nonblank empty/error states", () => { ["mine", "rewards", "team-members", "team-orders", "growth-center"].forEach((name) => assert.match(source(`miniprogram/pages/${name}/index.wxml`), /empty-state|loadError/)); });

test("28 operation center amounts use readable formatting", () => {
  assert.equal(fenToReadableCurrency(18652000), "¥186,520");
  assert.equal(fenToCompactCurrency(10000000), "10万元");
  assert.equal(fenToCompactCurrency(30000000), "30万元");
  assert.equal(fenToCompactCurrency(100000000), "100万元");
});
test("29 V3 growth requires both promotion conditions", () => {
  const code = source("miniprogram/pages/growth-center/index.wxml");
  assert.match(code, /两项条件须同时满足/); assert.doesNotMatch(code, /以下任一条件达成即可晋级/);
});
test("30 referral page does not expose development invitation controls", () => {
  const code = source("miniprogram/pages/referral/index.wxml") + source("miniprogram/pages/referral/index.js");
  assert.doesNotMatch(code, /开发测试|submitTestInvite|testInviteCode|模拟接收邀请/);
});
test("31 withdrawal entry follows real withdraw rule state", () => {
  const rewards = source("miniprogram/pages/rewards/index.wxml"); const wallet = source("miniprogram/pages/wallet/index.wxml");
  assert.match(rewards, /wx:if="{{summary\.canApply}}"/); assert.match(rewards, /当前暂无可申请结算奖励/); assert.match(rewards, /奖励结算暂未开放/); assert.match(rewards, /历史奖励仅供查询，模拟奖励不可提现/);
  assert.match(wallet, /奖励结算暂未开放/); assert.match(wallet, /withdraw-unavailable/); assert.match(wallet, /eligibilityMessage/);
  assert.match(wallet, /wx:if="{{formalWallet && !showHistory}}" class="wallet-hero"[^\n]*<button wx:if="{{rules.canApply}}"[^>]*bindtap="openWithdraw"/);
  assert.doesNotMatch(rewards + wallet, /disabled="{{!(?:summary\.withdrawEnabled|rules\.enabled)}}"/);
});
test("32 user-facing operation pages hide implementation terminology", () => {
  const code = ["growth-center", "referral", "team-orders"].map((name) => source(`miniprogram/pages/${name}/index.wxml`)).join("\n");
  assert.doesNotMatch(code, /identityLevel|settlementLevel|performanceRecords|V2\.1/);
});
test("33 wallet remains a compatible funding-record subpage of rewards", () => {
  assert.match(source("miniprogram/pages/wallet/index.json"), /结算记录/);
  const mine = source("miniprogram/pages/mine/index.js");
  assert.match(mine, /\/pages\/rewards\/index/); assert.match(mine, /\/pages\/wallet\/index/);
});
test("34 user navigation uses one rose brand system", () => {
  const app = source("miniprogram/app.json"); const tab = source("miniprogram/custom-tab-bar/index.wxss"); const tabLogic = source("miniprogram/custom-tab-bar/index.js");
  assert.match(app, /#71444D/); assert.match(app, /#985F69/); assert.match(tab, /#985f69/); assert.doesNotMatch(tabLogic, /activeIcon/);
});
test("35 team empty state has a deliberate team icon and concise labels", () => {
  const view = source("miniprogram/pages/mine/index.wxml"); const style = source("miniprogram/pages/mine/index.wxss");
  assert.match(view, /team-empty-icon/); assert.match(style, /\.team-empty-icon/); assert.match(view, /本季业绩/); assert.match(view, /有效订单/);
});
test("36 reward categories are horizontally scrollable with branded empty state", () => {
  const view = source("miniprogram/pages/rewards/index.wxml");
  assert.match(view, /scroll-x/); assert.match(view, /show-scrollbar="{{false}}"/); assert.match(view, /variant="income"/);
});
test("37 invitation actions use one primary and two secondary controls", () => {
  const view = source("miniprogram/pages/referral/index.wxml"); const style = source("miniprogram/pages/referral/index.wxss");
  assert.match(view, /copy-button/); assert.match(view, /invite-secondary/); assert.match(style, /grid-template-columns: 1fr 1fr/);
});
test("38 order status tabs scroll to the active item and expose refunds", () => {
  const view = source("miniprogram/pages/order-list/index.wxml"); const logic = source("miniprogram/pages/order-list/index.js");
  assert.match(view, /scroll-x/); assert.match(view, /scroll-into-view="{{activeTabId}}"/); assert.match(logic, /售后\/退款/); assert.match(logic, /REFUND_STATUSES/);
});

test("39 develop with local switch can use fixture", () => {
  assert.equal(previewConfig.isUiPreviewAllowed("develop", true), true);
  assert.notStrictEqual(businessDataSource.selectBusinessDataSource("develop", true, "mature"), businessApiService);
});
test("40 develop with preview disabled uses real businessApi", () => {
  assert.equal(previewConfig.isUiPreviewAllowed("develop", false), false);
  assert.strictEqual(businessDataSource.selectBusinessDataSource("develop", false, "mature"), businessApiService);
});
test("41 trial cannot enable preview even when switch is true", () => {
  assert.equal(previewConfig.isUiPreviewAllowed("trial", true), false);
  assert.strictEqual(businessDataSource.selectBusinessDataSource("trial", true, "mature"), businessApiService);
});
test("42 release cannot enable preview even when switch is true", () => {
  assert.equal(previewConfig.isUiPreviewAllowed("release", true), false);
  assert.strictEqual(businessDataSource.selectBusinessDataSource("release", true, "mature"), businessApiService);
});
test("43 fixture has no cloud or database write calls", () => {
  const code = source("miniprogram/dev-fixtures/business-preview.js");
  assert.doesNotMatch(code, /wx\.cloud|callFunction|collection\s*\(|\.add\s*\(|\.update\s*\(|\.set\s*\(/);
});
test("44 fixture exposes no payment refund or reward operation", () => {
  const preview = createBusinessPreview("mature");
  ["submitPayment", "confirmPayment", "requestRefund", "settleReward", "createOrder"].forEach((method) => assert.equal(preview[method], undefined));
});
test("45 mature fixture keeps INACTIVE members visible", () => {
  const members = buildMembers();
  assert.equal(members.length, 24); assert.ok(members.some((item) => item.participantStatus === "INACTIVE"));
  assert.ok(members.some((item) => item.depth >= 3));
});
test("46 PAID preview order is not recorded as performance", () => {
  const order = buildOrders().find((item) => item.status === "PAID");
  assert.ok(order); assert.equal(order.isPerformanceRecorded, false); assert.equal(order.performanceFen, 0);
});
test("47 RECEIVED preview order is recorded as performance", () => {
  const order = buildOrders().find((item) => item.status === "RECEIVED");
  assert.ok(order); assert.equal(order.isPerformanceRecorded, true); assert.ok(order.performanceFen > 0);
});
test("48 preview selector is rendered only behind the runtime availability flag", () => {
  const view = source("miniprogram/pages/mine/index.wxml"); const logic = source("miniprogram/pages/mine/index.js");
  assert.match(view, /wx:if="{{preview\.available}}"/); assert.match(logic, /空团队/); assert.match(logic, /成熟团队/);
});

test("49 team member UI uses explicit quarterly fields without changing cumulative fields", () => {
  const api = source("cloudfunctions/businessApi/index.js"); const page = source("miniprogram/pages/team-members/index.js");
  assert.match(api, /personalPerformanceFen: asNumber\(profile\.cumulativePersonalPerformanceFen\)/);
  assert.match(api, /quarterPersonalPerformanceFen: asNumber\(quarterly\.personalPerformanceFen\)/);
  assert.match(api, /quarterBusinessPerformanceFen: asNumber\(quarterly\.teamPerformanceFen\)/);
  assert.match(page, /quarterPersonalPerformanceFen/); assert.match(page, /quarterBusinessPerformanceFen/);
});
test("50 mature preview hierarchy aggregates to a consistent parent total", () => {
  const members = buildMembers();
  members.forEach((member) => {
    const childTotal = members.filter((item) => item.referrerUserId === member._id).reduce((total, item) => total + item.quarterBusinessPerformanceFen, 0);
    assert.equal(member.quarterBusinessPerformanceFen, member.quarterPersonalPerformanceFen + childTotal);
  });
  const rootTotal = members.filter((item) => item.depth === 1).reduce((total, item) => total + item.quarterBusinessPerformanceFen, 0);
  assert.equal(rootTotal, 58652000);
  assert.equal(buildOrders().filter((item) => item.isPerformanceRecorded).reduce((total, item) => total + item.performanceFen, 0), rootTotal);
});
test("51 member and team order cards remove meaningless decimal zeros", () => {
  assert.equal(fenToReadableCurrency(1999800), "¥19,998"); assert.equal(fenToCompactCurrency(6850000), "6.85万元");
  const view = source("miniprogram/pages/team-members/index.wxml") + source("miniprogram/pages/team-orders/index.wxml");
  assert.doesNotMatch(view, /\.00|personalPerformanceYuan|teamPerformanceYuan/);
});
test("52 preview direct members do not expose full contact", () => {
  const direct = buildMembers().filter((item) => item.depth === 1 && item.participantStatus === "ACTIVE");
  assert.ok(direct.length); direct.forEach((item) => { assert.equal(item.canCopyPhone, false); assert.equal(item.contactPhone, ""); });
});
test("53 second and deeper members remain masked without contact data", () => {
  const rows = buildMembers().filter((item) => item.depth >= 2);
  rows.forEach((item) => { assert.equal(item.canCopyPhone, false); assert.equal(item.contactPhone, ""); assert.match(item.maskedPhone, /\*\*\*\*/); });
});
test("54 INACTIVE members keep historical metrics without active contact", () => {
  const rows = buildMembers().filter((item) => item.participantStatus === "INACTIVE");
  assert.ok(rows.some((item) => item.quarterBusinessPerformanceFen > 0)); rows.forEach((item) => assert.equal(item.canCopyPhone, false));
  const view = source("miniprogram/pages/team-member-detail/index.wxml"); assert.match(view, /历史经营数据仍完整保留/); assert.match(view, /本季度经营数据/); assert.match(view, /历史累计档案/);
});
test("55 relationship depth filter separates direct second and deep members", () => {
  const rows = buildMembers();
  assert.ok(filterMembers(rows, { depthScope: "DIRECT" }).every((item) => item.depth === 1));
  assert.ok(filterMembers(rows, { depthScope: "SECOND" }).every((item) => item.depth === 2));
  assert.ok(filterMembers(rows, { depthScope: "DEEP" }).every((item) => item.depth >= 3));
});
test("56 member detail resolves the viewer from WX context and verifies the recommendation tree", () => {
  const code = source("cloudfunctions/businessApi/index.js");
  assert.match(code, /async function getMyTeamMemberDetail[\s\S]*const user = await currentUser\(\)/);
  assert.match(code, /const team = await collectDescendants\(user\._id\)/); assert.match(code, /team\.list\.find/);
});
test("57 forged target outside the team is rejected and current userId is never client supplied", () => {
  const code = source("cloudfunctions/businessApi/index.js");
  assert.match(code, /if \(!target\) throw business\("FORBIDDEN"/); assert.doesNotMatch(code, /params\.userId/);
});
test("58 trial and release member detail still use the real businessApi", () => {
  assert.strictEqual(businessDataSource.selectBusinessDataSource("trial", true, "mature").getMyTeamMemberDetail, businessApiService.getMyTeamMemberDetail);
  assert.strictEqual(businessDataSource.selectBusinessDataSource("release", true, "mature").getMyTeamMemberDetail, businessApiService.getMyTeamMemberDetail);
});
test("59 member cards open the registered read-only detail page", () => {
  assert.match(source("miniprogram/app.json"), /pages\/team-member-detail\/index/);
  assert.match(source("miniprogram/pages/team-members/index.wxml"), /bindtap="openMember"/);
  assert.doesNotMatch(source("miniprogram/pages/team-member-detail/index.js"), /update|save|submit|setIdentity|setReward/);
});
test("60 member list exposes quarterly scope, date-only join time and pagination completion", () => {
  const logic = source("miniprogram/pages/team-members/index.js"); const view = source("miniprogram/pages/team-members/index.wxml");
  assert.match(logic, /formatDate\(item\.boundAt\)/); assert.doesNotMatch(logic, /formatDateTime/);
  assert.match(logic, /本季度经营数据/); assert.match(view, /没有更多了/); assert.match(view, /未找到符合条件的团队成员/);
});

test("61 user-facing income pages use settlement rather than wallet or withdrawal semantics", () => {
  const code = ["mine", "rewards", "wallet", "withdraw"].map((name) => source(`miniprogram/pages/${name}/index.wxml`)).join("\n");
  assert.match(code, /可申请结算/); assert.match(code, /申请结算/); assert.match(code, /结算记录/);
  assert.doesNotMatch(code, /钱包余额|资金余额|自动提现|实时到账|自动打款|自动到账|申请提现|可提现/);
});
test("62 mine and rewards show the three reward accounting metrics", () => {
  const code = source("miniprogram/pages/mine/index.wxml") + source("miniprogram/pages/rewards/index.wxml");
  assert.match(code, /可申请结算/); assert.match(code, /待结算奖励/); assert.match(code, /累计奖励/);
});
test("63 settlement application collects bank receipt information", () => {
  const view = source("miniprogram/pages/withdraw/index.wxml"); const logic = source("miniprogram/pages/withdraw/index.js");
  ["收款人姓名", "开户银行", "银行卡号", "联系电话", "开户支行"].forEach((label) => assert.match(view, new RegExp(label)));
  ["payeeName", "bankName", "bankCardNo", "phone", "bankBranch"].forEach((field) => assert.match(logic, new RegExp(field)));
});
test("64 settlement pages explicitly describe external manual payment", () => {
  const code = source("miniprogram/pages/rewards/index.wxml") + source("miniprogram/pages/withdraw/index.wxml");
  assert.match(code, /外部银行渠道完成打款/); assert.match(code, /外部渠道完成/);
});
test("65 admin payment confirmation records external transfer facts before completion", () => {
  const view = source("admin-web/src/views/WithdrawalsPage.vue"); const api = source("cloudfunctions/adminRewardApi/index.js");
  assert.match(view, /确认已通过外部渠道打款/); assert.match(view, /externalPaidAt/); assert.match(view, /externalPaymentReference/);
  assert.match(api, /paymentInfo/); assert.match(api, /externalPaymentReference/);
});
test("66 user settlement list receives masked bank cards", () => {
  const api = source("cloudfunctions/walletApi/index.js"); const view = source("miniprogram/pages/wallet/index.wxml");
  assert.match(api, /maskBankCard/); assert.match(api, /bankCardMasked/); assert.doesNotMatch(api, /bankCardNo:\s*bankCardNo/); assert.match(view, /bankCardMasked/);
});
test("67 audit records bank card tail only", () => {
  const api = source("cloudfunctions/adminRewardApi/index.js");
  assert.match(api, /bankCardLast4/); assert.doesNotMatch(api, /after:\s*after\.accountInfoSnapshot/);
});
test("68 codebase contains no automatic bank or platform payout integration", () => {
  const code = source("cloudfunctions/shared/withdraw-service.js") + source("cloudfunctions/adminRewardApi/index.js") + source("cloudfunctions/walletApi/index.js");
  assert.doesNotMatch(code, /enterpriseTransfer|payToBank|mch_transfer|transferToBank|autoPayout|自动代付/);
});
test("69 settlement status mapping uses user-facing review and payment wording", () => {
  const code = source("miniprogram/pages/wallet/index.js");
  assert.match(code, /PENDING: "待审核"/); assert.match(code, /UNDER_REVIEW: "审核中"/);
  assert.match(code, /APPROVED: "待打款"/); assert.match(code, /PAID: "已完成"/); assert.match(code, /REJECTED: "已驳回"/);
});

console.log(`Business center tests: ${passed}/70 PASS`);
