const assert = require("assert"), fs = require("fs"), vm = require("vm");
const source = fs.readFileSync("admin-web/src/views/OrderDetailPage.vue", "utf8").split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
let reads = 0, failure = new Error("network"), warnings = [], errors = [];
const route = { params: { id: "A" } };
const context = { ref: v => ({ value: v }), reactive: v => v, useRoute: () => route, useRouter: () => ({}), onMounted() {}, onBeforeUnmount() {}, watch() {},
  getOrder: async id => { reads++; return { order: { _id: id, status: reads > 1 ? "RECEIVED" : "SHIPPED" } }; },
  processV3DueReceipt: async () => { throw failure; }, ElMessageBox: { confirm: async () => {} },
  ElMessage: { warning: v => warnings.push(v), error: v => errors.push(v), success() {}, info() {} }, friendlyError: e => e.message };
vm.createContext(context); vm.runInContext(source + "\nthis.api={load,processReceipt,detail};", context);
async function main() {
  await context.api.load(); await context.api.processReceipt();
  assert.strictEqual(reads, 2); assert.strictEqual(context.api.detail.value.order.status, "RECEIVED");
  assert.match(warnings[0], /结果尚未确定/); assert.strictEqual(errors.length, 0);
  failure = Object.assign(new Error("订单不存在"), { code: "ORDER_NOT_FOUND", functionName: "adminOrderApi" });
  await context.api.processReceipt(); assert.strictEqual(reads, 2); assert.strictEqual(errors[0], "订单不存在");
  console.log("Receipt network uncertainty refreshes order");
}
main().catch(e => { console.error(e); process.exitCode = 1; });
