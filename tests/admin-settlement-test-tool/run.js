const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const root = path.resolve(__dirname, "../..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const policyPath = path.join(root, "admin-web/src/config/test-tools-policy.js");
const environmentPolicyPath = path.join(root, "admin-web/src/config/environment-policy.js");
const service = read("admin-web/src/services/test-tools.js");
const page = read("admin-web/src/views/TestToolsPage.vue");
const layout = read("admin-web/src/layouts/AdminLayout.vue");
const router = read("admin-web/src/router/index.js");
const vite = read("admin-web/vite.config.js");

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test("1 exact TEST environment enables the tool", async () => {
  const { isTestToolsEnvironment, SETTLEMENT_TEST_ENV_ID } = await import(pathToFileURL(policyPath));
  assert.strictEqual(isTestToolsEnvironment({ valid: true, environmentName: "test", envId: SETTLEMENT_TEST_ENV_ID }), true);
});
test("2 production environment disables the tool", async () => {
  const { isTestToolsEnvironment } = await import(pathToFileURL(policyPath));
  const { PRODUCTION_CLOUDBASE_ENV_ID } = await import(pathToFileURL(environmentPolicyPath));
  assert.strictEqual(isTestToolsEnvironment({ valid: true, environmentName: "production", envId: PRODUCTION_CLOUDBASE_ENV_ID }), false);
});
test("3 another non-production environment cannot enable the tool", async () => {
  const { isTestToolsEnvironment } = await import(pathToFileURL(policyPath));
  assert.strictEqual(isTestToolsEnvironment({ valid: true, environmentName: "test", envId: "another-test-env" }), false);
});
test("4 menu and direct route both enforce TEST-only visibility", () => {
  assert.match(layout, /testToolsMenuItem/);
  assert.match(router, /testToolRoutes/);
  assert.match(vite, /mode === 'production'/);
  assert.match(vite, /testToolRoutes = \[\]; export const testToolsMenuItem = null/);
});
test("5 service reuses the shared CloudBase call and current session", () => {
  assert.match(service, /import\s*\{\s*callCloudFunction\s*\}\s*from\s*"\.\/cloud"/);
  assert.match(service, /callCloudFunction\("initTestEnvironment"/);
  assert.doesNotMatch(service, /cloudbase\.init|\.auth\(|signInWithPassword/);
});
test("6 request contains only business inputs and no claimed administrator identity", () => {
  assert.match(service, /action:\s*"createSettlementTestReward"/);
  assert.match(service, /confirmation:\s*CREATE_CONFIRMATION/);
  assert.match(service, /scenarioKey/);
  assert.doesNotMatch(service, /adminUid|openid|openId|isAdmin|event\.uid|force|envId/);
});
test("7 page converts yuan to fen and preserves the fixed safety cap", () => {
  assert.match(page, /yuanToFen\(form\.amountYuan\)/);
  assert.match(page, /amountFen\s*>\s*1000000/);
  assert.match(page, /amountYuan:\s*"1999\.80"/);
});
test("8 success and idempotent results are explicit and user id is masked", () => {
  assert.match(page, /测试奖励已生成/);
  assert.match(page, /幂等验证通过/);
  assert.match(page, /maskUserId\(userId\)/);
  assert.match(page, /未重复增加可申请结算金额/);
});
test("9 scenario is a fixed select with REJECT_FLOW_V1 as default", () => {
  assert.match(page, /scenarioKey:\s*"REJECT_FLOW_V1"/);
  assert.match(page, /value:\s*"NORMAL_FLOW_V1"/);
  assert.match(page, /value:\s*"REJECT_FLOW_V1"/);
  assert.match(page, /<el-select\s+v-model="form\.scenarioKey"/);
  assert.doesNotMatch(page, /<el-input[^>]+v-model="form\.scenarioKey"/);
});
test("10 result shows the exact selected scenario and amount", () => {
  assert.match(page, /场景：\{\{\s*result\.scenarioKey\s*\}\}/);
  assert.match(page, /金额：¥\{\{\s*fenToYuan\(result\.amountFen\)\s*\}\}/);
  assert.match(page, /createSettlementTestReward\(userId,\s*amountFen,\s*form\.scenarioKey\)/);
});
test("11 replacement scenario tool is present only inside the existing TEST-only page", () => {
  assert.match(page, /人员顶替测试场景/);
  assert.match(page, /初始化顶替测试树/);
  assert.match(page, /anchorUserId:\s*"a8add1456a96d40301308ebb57315f2a"/);
  assert.match(service, /action:\s*"prepareReplacementTestScenario"/);
  assert.match(service, /confirmation:\s*PREPARE_REPLACEMENT_CONFIRMATION/);
  assert.match(service, /prepareReplacementTestScenario\(anchorUserId\)/);
});
test("12 replacement preparation uses initTestEnvironment and cannot replace formal workflow", () => {
  assert.match(service, /callCloudFunction\("initTestEnvironment"/);
  assert.doesNotMatch(service, /replacementApi|submitReplacementRequest|approveReplacement/);
  assert.match(page, /不会修改 B 的身份、上级或财务数据/);
  assert.match(page, /replacementResult\.identifiers\.E\.inviteCode/);
});
test("13 replacement request sends only the anchor target and no claimed identity", () => {
  assert.match(service, /confirmation:\s*PREPARE_REPLACEMENT_CONFIRMATION,\s*anchorUserId/);
  assert.doesNotMatch(service, /event\.(?:userId|openid)|adminUid|isAdmin|impersonat|force/);
});

(async () => {
  let passed = 0;
  for (const item of tests) {
    try { await item.fn(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}`); console.error(error); }
  }
  console.log(`Admin settlement TEST tool tests: ${passed}/${tests.length} PASS`);
  if (passed !== tests.length) process.exitCode = 1;
})();
