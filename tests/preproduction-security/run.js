const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { normalizeThirdPartyTransactionNo } = require("../../cloudfunctions/shared/payment-transaction");
const { isExplicitShanghaiTimestamp, normalizeRewardRules } = require("../../cloudfunctions/shared/reward-rule-version");

let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log(`PASS ${name}`); }
function source(file) { return fs.readFileSync(path.join(__dirname, "../..", file), "utf8"); }

test("交易号标准化去空白并统一大写", () => assert.equal(normalizeThirdPartyTransactionNo(" tx 001 "), "TX001"));
test("空交易号被拒绝", () => assert.throws(() => normalizeThirdPartyTransactionNo("  ")));
test("付款申报使用事务占用交易号", () => assert.match(source("cloudfunctions/orderApi/index.js"), /claimTransactionNo\(transaction, db/));
test("订单保存标准化交易号", () => assert.match(source("cloudfunctions/orderApi/index.js"), /thirdPartyTransactionNoNormalized/));
test("退回付款释放未确认交易号", () => assert.match(source("cloudfunctions/adminOrderApi/index.js"), /releaseTransactionNo\(transaction, db/));
test("确认到账写审计", () => assert.match(source("cloudfunctions/adminOrderApi/index.js"), /PAYMENT_CONFIRMED/));
test("付款退回写审计", () => assert.match(source("cloudfunctions/adminOrderApi/index.js"), /PAYMENT_RETURNED/));
test("退款通过写审计", () => assert.match(source("cloudfunctions/adminOrderApi/index.js"), /REFUND_APPROVED/));
test("退款拒绝写审计", () => assert.match(source("cloudfunctions/adminOrderApi/index.js"), /REFUND_REJECTED/));
test("确认退款写审计", () => assert.match(source("cloudfunctions/adminOrderApi/index.js"), /REFUND_CONFIRMED/));
test("确认到账阻止INACTIVE买家", () => assert.match(source("cloudfunctions/adminOrderApi/index.js"), /buyer\.participantStatus === "INACTIVE"/));
test("邀请接口阻止INACTIVE推荐人", () => assert.match(source("cloudfunctions/referralApi/index.js"), /REFERRAL_INVITE_INACTIVE/));
test("顶替接口阻止INACTIVE上级", () => assert.match(source("cloudfunctions/shared/replacement-service.js"), /REFERRER_NOT_ACTIVE/));
test("收货迁移冻结规则版本", () => assert.match(source("cloudfunctions/orderApi/index.js"), /rewardRuleVersionFrozenAt/));
test("无时区生效时间被拒绝", () => assert.equal(isExplicitShanghaiTimestamp("2026-09-01 00:00:00"), false));
test("上海时区生效时间被接受", () => assert.equal(normalizeRewardRules({ v21EffectiveAt: "2026-09-01T00:00:00+08:00" }).v21EffectiveAt, "2026-08-31T16:00:00.000Z"));
test("区域负责人后台只读", () => {
  const page = source("admin-web/src/views/RegionAgentPage.vue");
  assert.doesNotMatch(page, /assignRegionAgent|deactivateRegionAgent/);
});
console.log(`Pre-production security tests: ${passed}/17 passed`);
