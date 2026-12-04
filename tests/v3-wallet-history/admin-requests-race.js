const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const file = path.join(__dirname, "../../admin-web/src/views/WithdrawalsPage.vue");
const script = fs.readFileSync(file, "utf8").split("<script setup>")[1].split("</script>")[0]
  .replace(/^import[\s\S]*?;\s*$/gm, "");
const lists = [], details = [], errors = [];
const context = {
  defineProps: () => ({ financeOnly:false }),
  ref: (value) => ({ value }), reactive: (value) => value, computed: (fn) => ({ get value() { return fn(); } }),
  onMounted() {}, ElMessage: { error: (message) => errors.push(message) },
  friendlyError: (error) => error.message,
  getWithdrawRequests: (params) => new Promise((resolve, reject) => lists.push({ params, resolve, reject })),
  getWithdrawRequestDetail: (id, scope) => new Promise((resolve, reject) => details.push({ id, scope, resolve, reject })),
};
vm.createContext(context);
vm.runInContext(script + "\nthis.page = { load, openDetail, toggleHistory, handleAction, formalAvailable, filters, rows, total, loadError, detail, drawerOpen, detailLoading };", context);

(async () => {
  const page = context.page;
  const first = page.load();
  page.filters.status = "PAID";
  const second = page.load();
  assert.strictEqual(lists[0].params.status, "");
  lists[1].resolve({ list: [{ _id: "new" }], total: 1 });
  await second;
  lists[0].resolve({ list: [{ _id: "old" }], total: 1 });
  await first;
  assert.strictEqual(page.rows.value[0]._id, "new");
  const failed = page.load();
  lists[2].reject(new Error("网络错误"));
  await failed;
  assert.strictEqual(page.rows.value.length, 0);
  assert.strictEqual(page.total.value, 0);
  assert.strictEqual(page.loadError.value, "网络错误");
  const oldDetail = page.openDetail({ _id: "old" });
  const newDetail = page.openDetail({ _id: "new" });
  details[1].resolve({ request: { _id: "new" } });
  await newDetail;
  details[0].reject(new Error("旧请求失败"));
  await oldDetail;
  assert.strictEqual(page.detail.value.request._id, "new");
  assert.strictEqual(page.drawerOpen.value, true);
  assert.strictEqual(page.detailLoading.value, false);
  assert.strictEqual(errors.length, 0);
  page.formalAvailable.value = true;
  const pendingFormal = page.openDetail({ _id: "formal" });
  const history = page.toggleHistory();
  assert.strictEqual(lists[3].params.scope, "HISTORY");
  assert.strictEqual(page.drawerOpen.value, false);
  details[2].resolve({ formalMode: true, request: { _id: "formal" } });
  await pendingFormal;
  assert.strictEqual(page.detail.value, null);
  await page.handleAction("review");
  lists[3].resolve({ list: [{ _id: "historical" }], total: 1 });
  await history;
  const historyDetail = page.openDetail({ _id: "historical" });
  assert.strictEqual(details[3].scope, "HISTORY");
  details[3].resolve({ request: { _id: "historical" } });
  await historyDetail;
  assert.strictEqual(page.detail.value.request._id, "historical");
  console.log("Admin withdrawal history ignores stale list and detail responses");
})().catch((error) => { console.error(error); process.exitCode = 1; });
