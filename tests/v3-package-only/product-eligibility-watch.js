const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const { createRequire } = require("module");
const path = require("path");
const vue = createRequire(path.resolve("admin-web/package.json"))("vue");
const source = fs.readFileSync("admin-web/src/views/ProductEditPage.vue", "utf8").split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
const context = { ...vue, onMounted() {}, onBeforeUnmount() {}, onBeforeRouteLeave() {},
  useRoute: () => ({ params: {}, query: {} }), useRouter: () => ({}), window: {} };
vm.createContext(context);
vm.runInContext(source + "\nthis.page={form,customEligibilityConfirmed};", context);
const { form, customEligibilityConfirmed: confirmed } = context.page;
form.packageCode = "CUSTOM";
for (const [object, key] of [[form.rewardConfig, "directEligible"], [form.performanceConfig, "teamPerformanceEligible"],
  [form.performanceConfig, "agentUpgradeEligible"], [form.performanceConfig, "directRecruitEligible"]]) {
  confirmed.value = true;
  object[key] = !object[key];
  assert.strictEqual(confirmed.value, false, key + " must invalidate confirmation immediately");
}
confirmed.value = true;
form.packageCode = "MASK";
assert.strictEqual(confirmed.value, false);
confirmed.value = true;
form.packageCode = "OTHER";
assert.strictEqual(confirmed.value, false);
console.log("Custom package eligibility changes invalidate confirmation synchronously");
