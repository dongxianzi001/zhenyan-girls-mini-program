const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync("admin-web/src/views/TestToolsPage.vue", "utf8")
  .split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
const confirmations = [], requests = [], notices = [];
const context = {
  ref(initial) {
    let value = initial;
    const listeners = [];
    return { get value() { return value; }, set value(next) { value = next; listeners.forEach((fn) => fn()); }, listeners };
  },
  reactive: (value) => value,
  watch: (target, callback) => target.listeners.push(callback),
  ElMessage: Object.fromEntries(["warning", "error", "info", "success"].map((kind) => [kind, (message) => notices.push({ kind, message })])),
  ElMessageBox: { confirm: (message) => new Promise((resolve) => confirmations.push({ message, resolve })) },
  processV3SimulatedWeek: (date) => new Promise((resolve) => requests.push({ date, resolve }))
};
vm.createContext(context);
vm.runInContext(source + "\nthis.api = { weeklyDate, weeklyResult, weeklyWorking, processWeekly };", context);

async function main() {
  const { weeklyDate, weeklyResult, weeklyWorking, processWeekly } = context.api;
  weeklyDate.value = "2026-11-04";
  const cancelledByChange = processWeekly();
  assert(confirmations[0].message.includes("2026-11-04"));
  weeklyDate.value = "2026-11-11";
  confirmations[0].resolve();
  await cancelledByChange;
  assert.strictEqual(requests.length, 0);
  assert(notices.some((notice) => notice.kind === "warning" && notice.message.includes("日期已变化")));
  assert.strictEqual(weeklyWorking.value, false);

  const pending = processWeekly();
  confirmations[1].resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(requests[0].date, "2026-11-11");
  weeklyDate.value = "2026-11-18";
  requests[0].resolve({ reason: "COMPLETE" });
  await pending;
  assert.strictEqual(weeklyResult.value, null);
  assert(notices.some((notice) => notice.message.includes("2026-11-11")));
  assert.strictEqual(weeklyWorking.value, false);
  console.log("Weekly simulation keeps the confirmed date and ignores stale results");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
