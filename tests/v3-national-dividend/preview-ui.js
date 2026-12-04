const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync("admin-web/src/views/TestToolsPage.vue", "utf8")
  .split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
const requests = [], errors = [];
const context = {
  ref: (initial) => {
    let value = initial;
    const listeners = [];
    return { get value() { return value; }, set value(next) { value = next; listeners.forEach((listener) => listener()); }, listeners };
  },
  reactive: (value) => value,
  watch: (target, callback) => target.listeners.push(callback),
  ElMessage: { warning() {}, error: (message) => errors.push(message) },
  previewV3NationalSimulation: (month) => new Promise((resolve, reject) => requests.push({ month, resolve, reject }))
};
vm.createContext(context);
vm.runInContext(source + "\nthis.api = { nationalMonth, nationalWorking, nationalResult, previewNational };", context);

async function main() {
  const { nationalMonth, nationalWorking, nationalResult, previewNational } = context.api;
  nationalMonth.value = "2026-09";
  const first = previewNational();
  nationalMonth.value = "2026-10";
  const second = previewNational();
  requests[0].resolve({ month: "2026-09" });
  await first;
  assert.strictEqual(nationalResult.value, null);
  assert.strictEqual(nationalWorking.value, true);
  requests[1].resolve({ month: "2026-10" });
  await second;
  assert.strictEqual(nationalResult.value.month, "2026-10");
  nationalMonth.value = "2026-11";
  assert.strictEqual(nationalResult.value, null);
  const mismatched = previewNational();
  requests[2].resolve({ month: "2026-10" });
  await mismatched;
  assert.strictEqual(nationalResult.value, null);
  assert(errors.some((message) => message.includes("月份不一致")));
  assert.strictEqual(nationalWorking.value, false);
  console.log("National preview ignores stale or mismatched month results");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
