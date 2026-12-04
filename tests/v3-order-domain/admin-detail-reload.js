const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const source = fs.readFileSync("admin-web/src/views/OrderDetailPage.vue", "utf8")
  .split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
let reads = 0;
const context = {
  ref: (value) => ({ value }), reactive: (value) => value,
  useRoute: () => ({ params: { id: "order" } }), useRouter: () => ({}),
  onMounted() {}, onBeforeUnmount() {}, watch() {},
  getOrder: async () => { if (++reads === 2) throw Error("网络中断"); return { order: { _id: "order", status: "RECEIVED" } }; },
  processV3DueReceipt: async () => ({ receipt: {}, processing: { lifetime: { success: false, code: "V3_GRADE_MONTH_INCOMPLETE" } } }),
  ElMessage: { error() {}, warning() {}, success() {}, info() {} }, ElMessageBox: { confirm: async () => {} },
  friendlyError: (error) => error.message
};
vm.createContext(context);
vm.runInContext(source + "\nthis.api = { load, loadError, detail, v3ReceiptResult, processReceipt };", context);
async function main() {
  const api = context.api;
  await api.load();
  await api.processReceipt();
  assert.strictEqual(api.loadError.value, true);
  assert.strictEqual(api.detail.value, null);
  assert.strictEqual(api.v3ReceiptResult.value.processing.lifetime.code, "V3_GRADE_MONTH_INCOMPLETE");
  await api.load();
  assert.strictEqual(api.loadError.value, false);
  assert.strictEqual(api.detail.value.order._id, "order");
  assert.strictEqual(api.v3ReceiptResult.value.processing.lifetime.code, "V3_GRADE_MONTH_INCOMPLETE");
  console.log("Order detail preserves processing result across reload failure");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
