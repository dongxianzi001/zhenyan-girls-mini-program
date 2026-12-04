const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const source = fs.readFileSync("admin-web/src/views/TestToolsPage.vue", "utf8").split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
let fail = false;
const errors = [];
const context = {
  ref: (value) => ({ value }), reactive: (value) => value, watch() {},
  ElMessage: { info() {}, success() {}, warning() {}, error: (message) => errors.push(message) },
  ElMessageBox: { confirm: async () => {} },
  processV3MonthlyPromotion: async () => { if (fail) throw Error("连接中断"); return { month: "2026-11", reason: "MORE_WORK", processed: 10 }; }
};
vm.createContext(context);
vm.runInContext(source + "\nthis.api = { processMonthly, monthlyWorking, monthlyResult };", context);
async function main() {
  await context.api.processMonthly();
  assert.strictEqual(context.api.monthlyResult.value.month, "2026-11");
  fail = true;
  await context.api.processMonthly();
  assert.strictEqual(context.api.monthlyResult.value, null);
  assert.strictEqual(context.api.monthlyWorking.value, false);
  assert.ok(errors[0].includes("连接中断"));
  console.log("Monthly tool clears stale results on retry failure");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
