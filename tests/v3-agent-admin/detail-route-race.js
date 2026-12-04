const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync("admin-web/src/views/AgentDetailPage.vue", "utf8")
  .split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
const route = { params: { id: "A" } };
const pending = {};
let confirmResolve;
let approvals = 0, resolveApproval, rejectApproval, delayedApproval = false, grantReads = 0;
const messages = [];
const context = {
  adminEnvironment: { environmentName: "test" },
  setTimeout, clearTimeout,
  ref: (value) => ({ value }), computed: (fn) => ({ get value() { return fn(); } }),
  useRoute: () => route, useRouter: () => ({}), onMounted() {}, watch() {},
  ElMessage: { error(message) { messages.push(["error", message]); }, success(message) { messages.push(["success", message]); }, warning(message) { messages.push(["warning", message]); } },
  ElMessageBox: { confirm: () => new Promise((resolve) => { confirmResolve = resolve; }) },
  getAgentDetail: (id) => new Promise((resolve) => { pending[id] = resolve; }),
  getAgentLevelHistory: () => Promise.resolve({ list: [] }),
  getV3AgentDetail: () => Promise.resolve({ enrolled: false }),
  getAgentPerformanceDetail: () => Promise.resolve({ list: [] }),
  listManualV3Grades: () => { grantReads++; return Promise.resolve({ list: [] }); },
  approveManualV3Grade: () => { approvals += 1; return delayedApproval ? new Promise((resolve, reject) => { resolveApproval = resolve; rejectApproval = reject; }) : Promise.resolve({ created: true }); },
  agentLevelText: (level) => level, fenToYuan: String, formatDate: String, friendlyError: () => "error"
};
vm.createContext(context);
vm.runInContext(source + "\nthis.api = { load, submitGrant, detail, v3Detail, historyError, legacyError, displayName, grantDialog, grantLevel, grantMonth };", context);

async function main() {
  const old = context.api.load();
  route.params.id = "B";
  const current = context.api.load();
  pending.B({ user: { nickname: "B" } });
  await current;
  pending.A({ user: { nickname: "A" } });
  await old;
  assert.strictEqual(context.api.detail.value.user.nickname, "B");

  context.api.grantDialog.value = true;
  context.api.grantLevel.value = "CITY";
  context.api.grantMonth.value = "2027-01";
  const submitting = context.api.submitGrant();
  await context.api.submitGrant();
  route.params.id = "C";
  const next = context.api.load();
  assert.strictEqual(context.api.grantDialog.value, false);
  confirmResolve();
  await submitting;
  assert.strictEqual(approvals, 0);
  pending.C({ user: { nickname: "C" } });
  await next;

  context.api.grantDialog.value = true;
  context.api.grantLevel.value = "CITY";
  context.api.grantMonth.value = "2027-01";
  const beforeSwitchBack = context.api.submitGrant();
  route.params.id = "D";
  const other = context.api.load();
  pending.D({ user: { nickname: "D" } });
  await other;
  route.params.id = "C";
  const back = context.api.load();
  pending.C({ user: { nickname: "C" } });
  await back;
  context.api.grantDialog.value = true;
  confirmResolve();
  await beforeSwitchBack;
  assert.strictEqual(approvals, 0);

  context.api.grantLevel.value = "CITY";
  context.api.grantMonth.value = "2027-01";
  const valid = context.api.submitGrant();
  confirmResolve();
  await valid;
  assert.strictEqual(approvals, 1);
  delayedApproval = true;
  context.api.grantDialog.value = true;
  const pendingApproval = context.api.submitGrant(); confirmResolve();
  await new Promise((resolve) => setImmediate(resolve));
  const messageCount = messages.length;
  route.params.id = "D"; const switched = context.api.load(); pending.D({ user: { nickname: "D" } }); await switched;
  resolveApproval({ created: true }); await pendingApproval;
  assert.strictEqual(messages.length, messageCount);
  context.api.grantDialog.value = true; context.api.grantLevel.value = "CITY"; context.api.grantMonth.value = "2027-01";
  const uncertain = context.api.submitGrant(); confirmResolve();
  await new Promise((resolve) => setImmediate(resolve));
  const previousReads = grantReads;
  rejectApproval(new Error("network lost")); await uncertain;
  assert.match(messages.at(-1)[1], /结果尚未确定/);
  assert.strictEqual(grantReads, previousReads + 1);
  assert.strictEqual(context.api.grantDialog.value, false);
  route.params.id = "E";
  context.getAgentLevelHistory = async () => { throw new Error("history unavailable"); };
  context.getV3AgentDetail = async () => ({ enrolled: true, identityLevel: "MEMBER" });
  const missingHistory = context.api.load();
  pending.E({ user: { nickname: "E" } });
  await missingHistory;
  assert.strictEqual(context.api.historyError.value, true);
  assert.strictEqual(context.api.v3Detail.value.enrolled, true);
  assert.strictEqual(context.api.detail.value.user.nickname, "E");
  route.params.id = "F";
  context.getAgentDetail = async () => { throw new Error("legacy unavailable"); };
  await context.api.load();
  assert.strictEqual(context.api.legacyError.value, true);
  assert.strictEqual(context.api.detail.value, null);
  assert.strictEqual(context.api.v3Detail.value.enrolled, true);
  assert.strictEqual(context.api.displayName(), "会员 F");
  const formalContext = vm.createContext({ ...context, adminEnvironment: { environmentName: "production" },
    getAgentDetail: () => assert.fail("Formal detail must skip legacy agent data"),
    getAgentLevelHistory: () => assert.fail("Formal detail must skip legacy level history"),
    getAgentPerformanceDetail: () => assert.fail("Formal detail must skip legacy performance"),
    getV3AgentDetail: async () => ({ formalV3: true, enrolled: true, nickname: "正式会员", canApproveManualGrade: false }),
    listManualV3Grades: async () => ({ formalV3: true, list: [], total: 0 }) });
  vm.runInContext(source + "\nthis.api = { load, submitGrant, displayName, grantDialog, grantLevel, grantMonth, canApproveGrant };", formalContext);
  await formalContext.api.load();
  assert.strictEqual(formalContext.api.displayName(), "正式会员");
  assert.strictEqual(formalContext.api.canApproveGrant.value, false);
  formalContext.api.grantDialog.value = true;
  formalContext.api.grantLevel.value = "CITY";
  formalContext.api.grantMonth.value = "2027-01";
  const previousApprovals = approvals;
  await formalContext.api.submitGrant();
  assert.strictEqual(approvals, previousApprovals);
  console.log("Agent detail ignores stale routes and rejects switched-user approval");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
