const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const source = fs.readFileSync("admin-web/src/views/OrderDetailPage.vue", "utf8")
  .split("<script setup>")[1].split("</script>")[0].replace(/^import .*;\s*$/gm, "");
const route = { params: { id: "A" } };
const pending = {};
const calls = [];
let confirmResolve, rejectConfirmPayment, shipFailure, returnFailure;
const warnings = [];
const reviewOrder = (orderNo) => ({ orderNo, economicDomain: "V3", status: "PAYMENT_REVIEW" });
let routeChanged;
let resolveProof, proofRequests = 0, proofResolvers = [];
let nextTimer = 0; const timers = new Map(); const errors = [];
const context = {
  ref: (value) => ({ value }), reactive: (value) => value,
  useRoute: () => route, useRouter: () => ({}), onMounted() {}, onBeforeUnmount() {},
  watch: (_, callback) => { routeChanged = callback; },
  ElMessage: { error(message) { errors.push(message); }, success() {}, info() {}, warning(message) { warnings.push(message); } },
  setTimeout: (fn) => { const id = ++nextTimer; timers.set(id, fn); return id; },
  clearTimeout: (id) => timers.delete(id),
  ElMessageBox: { confirm: () => new Promise((resolve) => { confirmResolve = resolve; }), prompt: () => new Promise((resolve) => { confirmResolve = () => resolve({ value: "reason" }); }) },
  getOrder: (id) => new Promise((resolve) => { pending[id] = resolve; }),
  confirmPayment: (id, version) => { calls.push(["confirm", id, version]); return rejectConfirmPayment ? new Promise((resolve, reject) => { rejectConfirmPayment = reject; }) : Promise.resolve(); },
  confirmFormalPayment: async (data) => { calls.push(["confirm-formal", data.orderId, data.paymentReviewVersion, data.actualAmountFen, data.actualTransactionNo, data.bankReceivedDate, data.bankVoucherRef]); },
  rejectPaymentDeclaration: async (id, reason, version) => { calls.push(["reject", id, version]); if (returnFailure) throw returnFailure; },
  rejectFormalPaymentDeclaration: async (id, reason, version) => { calls.push(["reject-formal", id, reason, version]); },
  shipOrder: async (data) => { calls.push(["ship", data.orderId]); if (shipFailure) throw shipFailure; },
  processV3DueReceipt: async (id) => { calls.push(["receipt", id]); return { receipt: {} }; },
  resolveCloudFileUrl: () => new Promise((resolve) => { proofRequests++; resolveProof = resolve; proofResolvers.push(resolve); }),
  adminEnvironment: { valid: true, environmentName: "test", envId: "zhenyan-test-d2grtc0azb3718b06" },
  fenToYuan: String, yuanToFen: (value) => Number(value) * 100, formatDate: String, friendlyError: () => "error"
};
vm.createContext(context);
vm.runInContext(source + "\nthis.api = { load, detail, canReviewPayment, isTestOrder, confirmIncomingPayment, returnPaymentDeclaration, processReceipt, ship, shipping, showPaymentProof, proofUrl, proofLoading };", context);

async function main() {
  const old = context.api.load();
  route.params.id = "B";
  const latest = context.api.load();
  pending.B({ order: reviewOrder("B"), paymentReviewVersion: "version-B" }); await latest;
  pending.A({ order: { orderNo: "A" } }); await old;
  assert.strictEqual(context.api.detail.value.order.orderNo, "B");
  context.api.detail.value.paymentReviewVersion = "";
  await context.api.confirmIncomingPayment();
  await context.api.returnPaymentDeclaration();
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(warnings.length, 2);
  assert.match(warnings[0], /凭证缺失或服务未配套更新/);
  warnings.length = 0;
  context.api.detail.value.paymentReviewVersion = "version-B";

  for (const action of ["confirmIncomingPayment", "returnPaymentDeclaration", "processReceipt"]) {
    const waiting = context.api[action]();
    const previous = route.params.id;
    route.params.id = previous === "B" ? "C" : "B";
    routeChanged(route.params.id, previous);
    confirmResolve();
    await waiting;
    assert.deepStrictEqual(calls, []);
    pending[route.params.id]({ order: reviewOrder(route.params.id), paymentReviewVersion: "version-next" });
    await Promise.resolve(); await Promise.resolve();
  }
  context.api.detail.value.order.paymentDeclaration = { proofImage: "cloud://different-environment.example/proof" };
  await context.api.showPaymentProof();
  assert.strictEqual(proofRequests, 0);
  assert.strictEqual(context.api.proofUrl.value, "");
  context.api.detail.value.order.paymentDeclaration = { proofImage: "cloud://zhenyan-test-d2grtc0azb3718b06.example/proof" };
  const proof = context.api.showPaymentProof();
  const previousProofOrder = route.params.id;
  route.params.id = "E"; routeChanged("E", previousProofOrder);
  pending.E({ order: { orderNo: "E" } }); await new Promise((resolve) => setImmediate(resolve));
  context.api.detail.value.order.paymentDeclaration = { proofImage: "cloud://zhenyan-test-d2grtc0azb3718b06.example/new" };
  const newProof = context.api.showPaymentProof();
  assert.strictEqual(proofRequests, 2);
  proofResolvers[0]("https://test.example/old"); await proof;
  assert.strictEqual(context.api.proofUrl.value, "");
  assert.strictEqual(context.api.proofLoading.value, true);
  proofResolvers[1]("https://test.example/new"); await newProof;
  assert.strictEqual(context.api.proofUrl.value, "https://test.example/new");
  const timedOut = context.api.showPaymentProof();
  timers.get(nextTimer)(); await timedOut;
  assert.strictEqual(context.api.proofLoading.value, false);
  assert.match(errors.at(-1), /加载失败/);
  const retry = context.api.showPaymentProof();
  proofResolvers[2]("https://test.example/late");
  await Promise.resolve();
  assert.strictEqual(context.api.proofLoading.value, true);
  proofResolvers[3]("https://test.example/retry"); await retry;
  assert.strictEqual(context.api.proofUrl.value, "https://test.example/retry");
  context.api.shipping.company = "Company";
  context.api.shipping.trackingNo = "123";
  route.params.id = "D";
  await context.api.ship();
  assert.deepStrictEqual(calls, []);
  const loadD = context.api.load();
  pending.D({ order: reviewOrder("D"), paymentReviewVersion: "version-D" }); await loadD;
  const valid = context.api.confirmIncomingPayment();
  confirmResolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(calls, [["confirm", "D", "version-D"]]);
  pending.D({ order: reviewOrder("D"), paymentReviewVersion: "version-next" });
  await valid;
  rejectConfirmPayment = true;
  const uncertain = context.api.confirmIncomingPayment();
  confirmResolve(); await new Promise((resolve) => setImmediate(resolve));
  rejectConfirmPayment(new Error("network lost")); await new Promise((resolve) => setImmediate(resolve));
  assert.match(warnings[0], /结果尚未确定/);
  pending.D({ order: { orderNo: "D", status: "PAID" } });
  await uncertain;
  assert.strictEqual(context.api.detail.value.order.status, "PAID");
  shipFailure = new Error("network lost");
  const uncertainShip = context.api.ship();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(warnings.at(-1), /发货结果尚未确定/);
  pending.D({ order: { orderNo: "D", status: "SHIPPED" } });
  await uncertainShip;
  assert.strictEqual(context.api.detail.value.order.status, "SHIPPED");
  returnFailure = new Error("network lost");
  Object.assign(context.api.detail.value, { order: reviewOrder("D"), paymentReviewVersion: "version-return" });
  const uncertainReturn = context.api.returnPaymentDeclaration();
  confirmResolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(calls.at(-1), ["reject", "D", "version-return"]);
  assert.match(warnings.at(-1), /退回结果尚未确定/);
  pending.D({ order: { orderNo: "D", status: "PENDING_PAYMENT" } });
  await uncertainReturn;
  assert.strictEqual(context.api.detail.value.order.status, "PENDING_PAYMENT");
  Object.assign(context.api.detail.value, { order: reviewOrder("D"), paymentReviewVersion: "version-stock" });
  context.confirmPayment = async () => { throw Object.assign(new Error("stock"), { code: "INSUFFICIENT_STOCK", functionName: "adminOrderApi" }); };
  const stockFailure = context.api.confirmIncomingPayment();
  confirmResolve(); await new Promise((resolve) => setImmediate(resolve));
  assert.match(warnings.at(-1), /本次未确认到账/);
  pending.D({ order: { orderNo: "D", status: "PAID" } });
  await stockFailure;
  assert.strictEqual(context.api.detail.value.order.status, "PAID");
  const production = "cloud1-d0gg4j781065160fc";
  const formalEnvironment = { valid: true, environmentName: "production", envId: production };
  const formalReview = { order: { ...reviewOrder("D"), fundDomain: "FORMAL", isTestData: false }, formalOrder: true,
    formalPaymentReview: true, paymentReviewVersion: "formal-review" };
  assert.equal(context.api.canReviewPayment(formalReview), false, "TEST rejects a formal review response");
  context.adminEnvironment = formalEnvironment;
  Object.assign(context.api.detail.value, { order: reviewOrder("D"), paymentReviewVersion: "mixed-response" });
  assert.equal(context.api.canReviewPayment(context.api.detail.value), false, "PROD cannot fall back to a simulated review");
  const beforeMismatch = calls.length;
  await context.api.confirmIncomingPayment();
  await context.api.returnPaymentDeclaration();
  assert.equal(calls.length, beforeMismatch);
  assert.equal(context.api.canReviewPayment({ ...formalReview, formalPaymentReview: false }), false);
  assert.equal(context.api.canReviewPayment({ ...formalReview, order: { ...formalReview.order, isTestData: true } }), false);
  Object.assign(context.api.detail.value, formalReview);
  assert.equal(context.api.canReviewPayment(context.api.detail.value), true);
  assert.equal(context.api.isTestOrder(context.api.detail.value), false);
  const formalPrompts = [];
  const prompt = context.ElMessageBox.prompt;
  context.ElMessageBox.prompt = async (message, title) => {
    formalPrompts.push(title);
    return { value: ["450.00", "2026-10-01", "SLIP-123", "RECEIPT-123"][formalPrompts.length-1] };
  };
  const formalConfirm = context.api.confirmIncomingPayment();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(formalPrompts, ["核对实际到账", "核对银行到账日", "银行核款凭据", "确认实际到账"]);
  assert.deepStrictEqual(calls.at(-1), ["confirm-formal", "D", "formal-review", 45000, "RECEIPT-123", "2026-10-01", "SLIP-123"]);
  pending.D(formalReview);
  await formalConfirm;
  context.ElMessageBox.prompt = prompt;
  const formalReturn = context.api.returnPaymentDeclaration();
  confirmResolve(); await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(calls.at(-1), ["reject-formal", "D", "reason", "formal-review"]);
  pending.D({ order: { orderNo: "D", status: "PENDING_PAYMENT" } });
  await formalReturn;
  const testFile = "cloud://zhenyan-test-d2grtc0azb3718b06.fixture/payment-proofs/D/1.png";
  const prodFile = `cloud://${production}.fixture/payment-proofs/D/1.png`;
  const detail = context.api.detail.value;
  Object.assign(detail.order, { _id: "D", paymentDeclaration: { proofImage: prodFile }, economicDomain: "V3",
    fundDomain: "FORMAL", isTestData: false });
  detail.formalOrder = true;
  context.adminEnvironment = { valid: true, environmentName: "test", envId: "zhenyan-test-d2grtc0azb3718b06" };
  await context.api.showPaymentProof();
  assert.equal(proofRequests, 4);
  context.adminEnvironment = formalEnvironment;
  detail.order.paymentDeclaration.proofImage = testFile;
  await context.api.showPaymentProof();
  detail.order.paymentDeclaration.proofImage = prodFile.replace("/D/", "/previous/");
  await context.api.showPaymentProof();
  detail.order.paymentDeclaration.proofImage = prodFile;
  detail.order.isTestData = true;
  await context.api.showPaymentProof();
  assert.equal(proofRequests, 4);
  detail.order.isTestData = false;
  const viewFormalProof = context.api.showPaymentProof();
  assert.equal(proofRequests, 5);
  resolveProof("https://production.example/proof");
  await viewFormalProof;
  assert.equal(context.api.proofUrl.value, "https://production.example/proof");
  console.log("Order detail rejects stale or switched-order mutations");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

const template = fs.readFileSync("admin-web/src/views/OrderDetailPage.vue", "utf8").split("<template>")[1];
assert.ok(template.includes('v-if="detail.order.shippingInfo"'));
assert.ok(!template.includes("detail.order.shippingInfo && detail.order.status === 'SHIPPED'"));
