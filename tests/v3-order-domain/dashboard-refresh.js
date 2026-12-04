const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const source = fs.readFileSync(path.join(__dirname, "../../admin-web/src/views/DashboardPage.vue"), "utf8");
const script = source.split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
const pending = [];
let unmount;
const context = {
  ref: (value) => ({ value }), computed: (fn) => ({ get value() { return fn(); } }),
  useRouter: () => ({}), onMounted() {}, onBeforeUnmount(fn) { unmount = fn; },
  getDashboardStats: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  getRecentOrders: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  friendlyError: (e) => e.message, ElMessage: { error() {} }
};
vm.createContext(context);
vm.runInContext(script + "\nthis.page = { load, stats, recentOrders, loading, error };", context);
async function main() {
  const page = context.page;
  const old = page.load(), fresh = page.load();
  pending[2].resolve({ paymentReviewCount: 1 }); pending[3].resolve({ list: [{ _id: "new" }] });
  await fresh;
  pending[0].resolve({ paymentReviewCount: 0 }); pending[1].resolve({ list: [{ _id: "old" }] });
  await old;
  assert.strictEqual(page.stats.value.paymentReviewCount, 1);
  assert.strictEqual(page.recentOrders.value[0]._id, "new");
  const failed = page.load(); pending[4].reject(new Error("网络错误")); pending[5].resolve({ list: [] });
  await failed;
  assert.strictEqual(page.error.value, "网络错误");
  assert.ok(source.includes('v-if="!error" v-loading="loading" class="dashboard-grid"'));
  const leaving = page.load(); unmount(); pending[6].resolve({ paymentReviewCount: 2 }); pending[7].resolve({ list: [] });
  await leaving;
  assert.strictEqual(page.stats.value.paymentReviewCount, 1);
  console.log("Dashboard ignores stale requests and hides stale data after failures");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
