const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync("admin-web/src/views/ReplacementReviewPage.vue", "utf8")
  .split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
const requests = [];
const context = {
  ref: (value) => ({ value }), onMounted() {}, ElMessage: { error() {} },
  getReplacementRecords: (params) => new Promise((resolve, reject) => requests.push({ params, resolve, reject }))
};
vm.createContext(context);
vm.runInContext(source + "\nthis.api = { load, status, records, total, currentPage, loading, loadError };", context);

(async () => {
  const a = context.api;
  const first = a.load(1);
  a.status.value = "APPROVED";
  const second = a.load(1);
  requests[1].resolve({ list: [{ _id: "new" }], total: 80 });
  await second;
  requests[0].resolve({ list: [{ _id: "stale" }], total: 1 });
  await first;
  assert.strictEqual(a.records.value[0]._id, "new");
  const next = a.load(2);
  assert.strictEqual(requests[2].params.page, 2);
  requests[2].reject(new Error("网络错误"));
  await next;
  assert.strictEqual(a.currentPage.value, 2);
  assert.strictEqual(a.loadError.value, "网络错误");
  const retry = a.load(a.currentPage.value);
  requests[3].resolve({ list: [{ _id: "page2" }], total: 80 });
  await retry;
  assert.strictEqual(a.records.value[0]._id, "page2");
  assert.strictEqual(a.currentPage.value, 2);
  assert.strictEqual(a.loading.value, false);
  console.log("Historical replacement list supports pagination and ignores stale responses");
})().catch((error) => { console.error(error); process.exitCode = 1; });
