const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const cases = [];
const test = (name, fn) => cases.push({ name, fn });

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(target) : [target];
  });
}

test("1 all mini program JSON files parse", () => {
  walk(path.join(root, "miniprogram")).filter((file) => file.endsWith(".json")).forEach((file) => JSON.parse(fs.readFileSync(file, "utf8")));
});

test("2 page JSON does not use enableShareAppMessage", () => {
  walk(path.join(root, "miniprogram", "pages")).filter((file) => file.endsWith(".json")).forEach((file) => {
    assert.ok(!Object.prototype.hasOwnProperty.call(JSON.parse(fs.readFileSync(file, "utf8")), "enableShareAppMessage"), file);
  });
});

test("3 product sharing uses the page lifecycle API", () => {
  assert.match(read("miniprogram/pages/product-detail/index.js"), /onShareAppMessage\s*\(/);
  assert.match(read("miniprogram/pages/product-detail/index.wxml"), /open-type="share"/);
});

test("4 custom tab bar avoids descendant type pseudo selectors", () => {
  const wxss = read("miniprogram/custom-tab-bar/index.wxss");
  assert.doesNotMatch(wxss, /\bview::(?:before|after)/);
  assert.match(wxss, /\.tab-symbol-detail::before/);
  assert.match(read("miniprogram/custom-tab-bar/index.wxml"), /class="tab-symbol-detail"/);
});

test("5 custom tab routes and cart badge behavior are unchanged", () => {
  const app = JSON.parse(read("miniprogram/app.json"));
  assert.deepStrictEqual(app.tabBar.list.map((item) => item.pagePath), ["pages/home/index", "pages/category/index", "pages/cart/index", "pages/mine/index"]);
  assert.match(read("miniprogram/custom-tab-bar/index.wxml"), /item\.cart && cartCount/);
  assert.match(read("miniprogram/custom-tab-bar/index.js"), /setCartCount\(count\)/);
});

test("6 refund approval and completion replace current review text", () => {
  const source = read("cloudfunctions/adminOrderApi/index.js");
  const approve = source.slice(source.indexOf("async function approveRefund"), source.indexOf("async function rejectRefund"));
  const complete = source.slice(source.indexOf("async function confirmRefunded"), source.indexOf("async function shipOrder"));
  assert.match(approve, /refundReview:\s*\{[\s\S]*status:\s*"APPROVED"[\s\S]*message:\s*""/);
  assert.doesNotMatch(approve, /refundReview:\s*Object\.assign/);
  assert.match(complete, /refundReview:\s*\{[\s\S]*status:\s*"COMPLETED"[\s\S]*message:\s*""/);
});

test("7 refund rejection remains in immutable audit", () => {
  const source = read("cloudfunctions/adminOrderApi/index.js");
  assert.match(source, /"REFUND_REJECTED"/);
  assert.match(source, /writeOrderAudit/);
});

test("8 legacy simulated payment is not a callable production action", () => {
  const source = read("cloudfunctions/adminOrderApi/index.js");
  const router = source.slice(source.indexOf("switch (params.action)"));
  assert.doesNotMatch(router, /case\s+["']markPaidForDev["']/);
  assert.doesNotMatch(read("admin-web/src/services/order.js"), /markPaidForDev/);
  assert.doesNotMatch(source, /async function markPaidForDev/);
});

test("9 production Admin bundle excludes test tool routes", () => {
  const vite = read("admin-web/vite.config.js");
  assert.match(vite, /mode === 'production'/);
  assert.match(vite, /testToolRoutes = \[\]; export const testToolsMenuItem = null/);
});

test("10 unregistered mini program demo pages are unreachable", () => {
  const app = JSON.parse(read("miniprogram/app.json"));
  assert.ok(!app.pages.some((page) => /(?:example|test)/i.test(page)));
});

test("11 settlement statuses distinguish approval from payment", () => {
  const mini = read("miniprogram/pages/wallet/index.js");
  const admin = read("admin-web/src/views/WithdrawalsPage.vue");
  assert.match(mini, /APPROVED: "审核通过"/);
  assert.match(mini, /PAYING: "打款中"/);
  assert.match(mini, /PAID: "已打款"/);
  assert.match(admin, /APPROVED[^\n]+审核通过/);
  assert.match(admin, /PAYING[^\n]+打款中/);
  assert.match(admin, /PAID[^\n]+已打款/);
});

test("12 primary settlement pages avoid misleading cash-wallet copy", () => {
  const files = [
    "miniprogram/pages/wallet/index.wxml",
    "miniprogram/pages/wallet/index.js",
    "admin-web/src/views/WalletsPage.vue",
    "admin-web/src/views/WithdrawalsPage.vue",
    "admin-web/src/views/QuarterSettlementPage.vue",
    "admin-web/src/views/RewardCenterPage.vue",
    "admin-web/src/layouts/AdminLayout.vue"
  ];
  files.forEach((file) => {
    assert.doesNotMatch(read(file), /钱包余额|自动到账|即时到账|佣金提现/, file);
    assert.doesNotMatch(read(file), /申请提现/, file);
  });
  const rewards = read("miniprogram/pages/rewards/index.wxml");
  assert.match(rewards, /wx:if="{{formalMode}}" class="hero-actions">\s*<button class="withdraw-button" bindtap="openWithdraw">申请提现/);
  assert.doesNotMatch(rewards, /钱包余额|自动到账|即时到账|佣金提现/);
});

test("13 user banking data is masked and audit stores only safe summaries", () => {
  const wallet = read("cloudfunctions/walletApi/index.js");
  const admin = read("cloudfunctions/adminRewardApi/index.js");
  const audit = admin.slice(admin.indexOf("function withdrawalAudit"), admin.indexOf("async function listWithdrawRequests"));
  assert.match(wallet, /maskBankCard/);
  assert.match(wallet, /bankCardMasked/);
  assert.match(audit, /bankCardLast4/);
  assert.match(audit, /externalPaymentReferenceMasked/);
  assert.doesNotMatch(audit, /\n\s*externalPaymentReference:\s*/);
});

test("14 normal admin lists use masked personal data", () => {
  assert.match(read("cloudfunctions/adminOrderApi/index.js"), /maskedPhone:\s*maskPhone/);
  assert.match(read("cloudfunctions/adminRewardApi/index.js"), /maskedPhone:\s*maskPhone/);
  assert.match(read("admin-web/src/views/WithdrawalsPage.vue"), /bankCardLast4|bankCardMasked|bankCard\(request\)/);
});

test("15 internal errors retain a safe user-facing message", () => {
  const errors = read("admin-web/src/utils/errors.js");
  assert.match(errors, /INTERNAL_ERROR:[^\n]+服务暂不可用/);
  assert.doesNotMatch(errors, /stack|E11000|FailedOperation/);
});

test("16 CSV exports neutralize formula-like text and preserve amounts", async () => {
  let csv;
  let clicked = false;
  const context = {
    Blob,
    URL: { createObjectURL(value) { csv = value; return "blob:fixture"; }, revokeObjectURL() {} },
    document: { createElement: () => ({ click() { clicked = true; } }) }
  };
  vm.runInNewContext(read("admin-web/src/utils/csv.js").replace("export function", "function"), context);
  context.downloadCsv("fixture.csv", [{ label: "名称", value: (value) => value }], [
    "=1+1", "  ＋1+1", "\t@name", "-20.50", "昵称,\"甲\"", ""
  ]);
  assert.ok(clicked);
  assert.deepStrictEqual(Buffer.from(await csv.arrayBuffer()).toString("utf8").split("\r\n"), [
    '\uFEFF"名称"', '"文本：=1+1"', '"文本：  ＋1+1"', '"文本：\t@name"', '"-20.50"', '"昵称,""甲"""', '""'
  ]);
});

(async () => {
  let passed = 0;
  for (const item of cases) {
    try {
      await item.fn();
      passed += 1;
      console.log(`PASS ${item.name}`);
    } catch (error) {
      console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`);
    }
  }
  console.log(`\nPre-release P2 tests: ${passed}/${cases.length} passed`);
  if (passed !== cases.length) process.exitCode = 1;
})();
