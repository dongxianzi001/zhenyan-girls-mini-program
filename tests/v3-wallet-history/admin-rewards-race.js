const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const file = path.join(__dirname, "../../admin-web/src/views/RewardCenterPage.vue");
const script = fs.readFileSync(file, "utf8").split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
const lists = [], details = [], errors = [];
const context = {
  adminEnvironment: { environmentName: "test" },
  ref: (value) => ({ value }), reactive: (value) => value, computed: (fn) => ({ get value() { return fn(); } }),
  useRoute: () => ({ query: {} }), useRouter: () => ({ replace() {} }), onMounted() {}, watch() {},
  ElMessage: { error: (message) => errors.push(message) }, friendlyError: (error) => error.message,
  getRewardLedgers: (params) => new Promise((resolve, reject) => lists.push({ params, resolve, reject })),
  getRewardLedgerDetail: (id) => new Promise((resolve, reject) => details.push({ id, resolve, reject }))
};
vm.createContext(context);
vm.runInContext(script + "\nthis.page = { load, openDetail, filters, rows, total, loadError, detail, drawerOpen, detailLoading };", context);
(async () => {
  const page = context.page;
  const first = page.load(); page.filters.status = "SETTLED"; const second = page.load();
  assert.strictEqual(lists[0].params.status, ""); assert.strictEqual(lists[1].params.status, "SETTLED");
  lists[1].resolve({ list: [{ _id: "new" }], total: 1 }); await second;
  lists[0].resolve({ list: [{ _id: "old" }], total: 1 }); await first;
  assert.strictEqual(page.rows.value[0]._id, "new");
  const failed = page.load(); lists[2].reject(new Error("网络错误")); await failed;
  assert.strictEqual(page.rows.value.length, 0); assert.strictEqual(page.total.value, 0); assert.strictEqual(page.loadError.value, "网络错误");
  const oldDetail = page.openDetail({ _id: "old" }); const newDetail = page.openDetail({ _id: "new" });
  details[1].resolve({ ledger: { _id: "new" } }); await newDetail;
  details[0].reject(new Error("旧请求失败")); await oldDetail;
  assert.strictEqual(page.detail.value.ledger._id, "new"); assert.strictEqual(page.drawerOpen.value, true);
  assert.strictEqual(page.detailLoading.value, false); assert.strictEqual(errors.length, 0);
  const nationalRequests = [];
  let changeMonth;
  const production = vm.createContext({ ...context, adminEnvironment: { environmentName: "production" },
    watch: (source, callback) => { if (typeof source !== "function") changeMonth = callback; },
    getRewardLedgers: () => assert.fail("Formal dashboard must not query historical rewards"),
    prepareNationalSources: async () => {},
    previewFormalNationalMonth: (month) => new Promise((resolve, reject) => nationalRequests.push({ month, resolve, reject })) });
  vm.runInContext(script + "\nthis.page = { load, nationalMonth, nationalPreview, nationalError, previewNational };", production);
  const national = production.page;
  await national.load();
  national.nationalMonth.value = "2026-10";
  const october = national.previewNational(); await new Promise(setImmediate);
  national.nationalMonth.value = "2026-11";
  changeMonth();
  const november = national.previewNational(); await new Promise(setImmediate);
  const result = { domain: "V3", fundDomain: "FORMAL", isTestData: false, status: "PREVIEW_ONLY", allocations: [], eventCount: 0, sources: [] };
  nationalRequests[1].resolve({ ...result, month: "2026-11" }); await november;
  nationalRequests[0].resolve({ ...result, month: "2026-10" }); await october;
  assert.strictEqual(national.nationalPreview.value.month, "2026-11");
  const simulation = national.previewNational(); await new Promise(setImmediate);
  nationalRequests[2].resolve({ ...result, month: "2026-11", isTestData: true }); await simulation;
  assert.strictEqual(national.nationalPreview.value, null);
  assert.match(national.nationalError.value, /核算结果无效/);
  console.log("Admin reward history ignores stale list and detail responses");
})().catch((error) => { console.error(error); process.exitCode = 1; });
