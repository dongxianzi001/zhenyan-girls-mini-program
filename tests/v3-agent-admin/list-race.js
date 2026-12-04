const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const script = fs.readFileSync(path.join(__dirname, "../../admin-web/src/views/AgentsPage.vue"), "utf8")
  .split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
const requests = [], avatars = [], errors = [];
const context = {
  ref: (value) => ({ value }), reactive: (value) => value,
  useRoute: () => ({ query: {} }), useRouter: () => ({ replace() {}, push() {} }),
  watch() {}, onMounted() {},
  getV3Agents: (query) => new Promise((resolve, reject) => requests.push({ query, resolve, reject })),
  resolveCloudFileUrl: (url) => new Promise((resolve) => avatars.push({ url, resolve })),
  friendlyError: (error) => error.message, ElMessage: { error: (message) => errors.push(message) }
};
vm.createContext(context);
vm.runInContext(script + "\nthis.page = { load, rows, filters, total, loading, loadError };", context);
async function main() {
  const page = context.page;
  const first = page.load();
  requests[0].resolve({ list: [{ _id: "old", avatarUrl: "old-image" }], total: 1 });
  await new Promise(setImmediate);
  page.filters.level = "CITY";
  const second = page.load();
  requests[1].resolve({ list: [{ _id: "new" }], total: 1 });
  await second;
  avatars[0].resolve("url");
  await first;
  assert.strictEqual(page.rows.value[0]._id, "new");
  assert.strictEqual(page.loading.value, false);
  const failure = page.load();
  assert.strictEqual(page.rows.value.length, 0);
  requests[2].reject(new Error("网络错误"));
  await failure;
  assert.strictEqual(page.loadError.value, true);
  assert.strictEqual(page.rows.value.length, 0);
  assert.deepStrictEqual(errors, ["网络错误"]);
  console.log("V3 agent list ignores stale responses and supports retry after failure");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
