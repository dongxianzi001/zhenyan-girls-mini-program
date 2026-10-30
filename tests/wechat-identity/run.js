const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { resolveWechatOpenId, assertWechatUserIdentity } = require("../../cloudfunctions/shared/wechat-identity");

const root = path.join(__dirname, "../..");
const functions = ["userApi", "businessApi", "referralApi", "orderApi", "addressApi", "walletApi", "replacementApi"];
function source(file) { return fs.readFileSync(path.join(root, file), "utf8"); }
function businessError(code, message) { const error = new Error(message); error.code = code; return error; }

let passed = 0;
function test(name, run) { run(); passed += 1; console.log(`PASS ${name}`); }

test("9 shared resolver trusts only WXContext.OPENID", () => {
  assert.strictEqual(resolveWechatOpenId({ getWXContext: () => ({ OPENID: "openid_a" }) }, businessError), "openid_a");
  const code = source("cloudfunctions/shared/wechat-identity.js");
  assert.doesNotMatch(code, /event\.(?:openid|openId|userId)|DEFAULT_OPENID|TEST_OPENID|fallback/i);
});

test("10 missing WXContext identity fails with a dedicated code", () => {
  assert.throws(
    () => resolveWechatOpenId({ getWXContext: () => ({}) }, businessError),
    (error) => error.code === "WECHAT_IDENTITY_NOT_AVAILABLE"
  );
});

test("11 returned user must match the resolved OPENID", () => {
  assert.strictEqual(assertWechatUserIdentity({ openid: "openid_a" }, "openid_a", businessError).openid, "openid_a");
  assert.throws(
    () => assertWechatUserIdentity({ openid: "openid_a" }, "openid_b", businessError),
    (error) => error.code === "USER_IDENTITY_MISMATCH"
  );
});

test("12 all current-user APIs use the same shared resolver", () => {
  functions.forEach((name) => assert.match(source(`cloudfunctions/${name}/index.js`), /_shared\/wechat-identity/));
  ["userApi", "businessApi", "referralApi", "walletApi", "replacementApi"].forEach((name) => {
    assert.match(source(`cloudfunctions/${name}/index.js`), /assertWechatUserIdentity/);
  });
});

test("13 identity-sensitive functions pin the current wx-server-sdk", () => {
  functions.forEach((name) => {
    const pkg = JSON.parse(source(`cloudfunctions/${name}/package.json`));
    assert.strictEqual(pkg.dependencies["wx-server-sdk"], "3.0.1", name);
  });
});

test("14 UI Preview and Seed fixtures cannot affect server identity", () => {
  const serverCode = functions.map((name) => source(`cloudfunctions/${name}/index.js`)).join("\n");
  assert.doesNotMatch(serverCode, /UI_PREVIEW_MODE|business-preview|dev-fixtures|TEST_OPENID_/);
  assert.match(source("miniprogram/config/ui-preview.js"), /envVersion === "develop"/);
});

console.log(`\n${passed}/6 shared identity tests passed; 8 userApi scenarios run in referral suite.`);
