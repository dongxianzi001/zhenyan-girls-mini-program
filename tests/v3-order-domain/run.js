const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const { createRequire } = require("module");
const file = path.resolve(__dirname, "../../cloudfunctions/orderApi/index.js");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const now = new Date();
let state = {
  users: [{ _id: "u", openid: "wx-u", status: "active" }],
  addresses: [{ _id: "a", openid: "wx-u" }], orders: [],
  v3EconomicMembers: [{ _id: "V3_MEMBER:u", userId: "u", domain: "V3" }],
  v3InitialMemberIdentities: [{ _id: "INITIAL_MEMBER:u", memberId: "V3_MEMBER:u", userId: "u", domain: "V3", type: "INITIAL_MEMBER", level: "MEMBER", effectiveAt: now, createdAt: now }]
};
let transactionBehavior = "";
let generatedOrderId = 0;
let overlappingOrderTransactions = 0;
let releaseOverlappingTransactions;
let overlappingTransactionsReady;
function matches(row, filter) {
  if (filter.or) return filter.or.some((branch) => matches(row, branch));
  return Object.entries(filter).every(([key, value]) => {
    if (value?.in) return value.in.includes(row[key]);
    if (value?.nin) return !value.nin.includes(row[key]);
    return row[key] === value;
  });
}
function collection(rows, name) {
  let filter = {};
  let limit = Infinity;
  let offset = 0;
  const found = () => (rows[name] || []).filter((row) => matches(row, filter));
  const query = {
    where(value) { filter = value; return query; }, limit(value) { limit = value; return query; },
    orderBy() { return query; }, skip(value) { offset = value; return query; },
    async count() { return { total: found().length }; },
    async get() { return { data: found().slice(offset, offset + limit) }; },
    aggregate() {
      return {
        match(value) { filter = value; return this; },
        group() { return this; },
        async end() {
          const counts = new Map();
          for (const row of found()) counts.set(row.status, (counts.get(row.status) || 0) + 1);
          return { list: Array.from(counts, ([_id, count]) => ({ _id, count })) };
        }
      };
    },
    async add({ data }) { const row = { ...data, _id: data._id || `order-${++generatedOrderId}` }; rows[name].push(row); return { _id: row._id }; }
  };
  return query;
}
const db = { command: { or: (...branches) => ({ or: branches }), in: (values) => ({ in: values }),
  nin: (values) => ({ nin: values }), aggregate: { sum: (value) => value } },
  serverDate: () => now, collection: (name) => collection(state, name), async runTransaction(callback) {
  if (transactionBehavior) {
    const behavior = transactionBehavior; transactionBehavior = "";
    if (behavior === "conflict") throw Object.assign(new Error("ResourceUnavailable.TransactionConflict"), { code: "ResourceUnavailable.TransactionConflict" });
    if (behavior !== "missing") state.orders.push({ _id: "concurrent", openid: "wx-u", clientRequestId: "r", economicDomain: behavior === "foreign" ? "V2" : "V3", buyerMemberId: "V3_MEMBER:u", buyerUserId: "u", goodsAmountFen: behavior === "price" ? 45000 : 995000, checkoutAddressId: behavior === "changed" ? "other" : "a", addressSnapshot: { postalCode: "" }, items: [{ productId: "p", quantity: 1 }] });
    throw new Error("E11000 duplicate key");
  }
  const copy = structuredClone(state);
  const result = await callback({ collection: (name) => collection(copy, name) });
  if (overlappingTransactionsReady) {
    const ready = overlappingTransactionsReady;
    overlappingOrderTransactions += 1;
    if (overlappingOrderTransactions === 2) releaseOverlappingTransactions();
    await ready;
    const order = result.order;
    if (state.orders.some((row) => row._id === order._id)) throw new Error("E11000 duplicate key");
    state.orders.push(order);
    return { result };
  }
  state = copy;
  return { result };
} };
let checkoutAmount = 995000;
let checkoutProductId = "p";
let mixed = false;
let invalidConfig = false;
let configuredPackage = false;
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: "wx-u" }), async callFunction({ name, data }) {
  assert.equal(name, "productApi");
  assert.equal(data.action, "validateCheckout");
  if (sandbox.process.env.V3_FORMAL_ORDER_RELEASE === "enabled") {
    // The live dual entry sends unmarked requests to the legacy product catalogue.
    if (data.zhenyanClientVersion !== 3) return { result: { success: false, code: "PRODUCT_NOT_FOUND", message: "部分商品不存在" } };
  } else {
    assert.equal(Object.hasOwn(data, "zhenyanClientVersion"), false);
  }
  const items = [{ productId: checkoutProductId, productType: "PACKAGE", packageCode: "PRINCIPAL", name: "套餐", quantity: 1, priceFen: 995000, subtotalFen: 995000, rewardConfig: { directEligible: true }, performanceConfig: { agentUpgradeEligible: true, teamPerformanceEligible: true, directRecruitEligible: true } }];
  if (configuredPackage) { items[0].packageCode = "NEW_PACKAGE"; items[0].rewardConfig.directEligible = false; items[0].performanceConfig.teamPerformanceEligible = false; }
  if (invalidConfig) items[0].performanceConfig.directRecruitEligible = false;
  if (mixed) items.push({ ...items[0], productId: "p2" });
  return { result: { success: true, data: { items, goodsAmountFen: checkoutAmount, totalQuantity: items.length } } };
} };
const localRequire = createRequire(file);
let receiptCall;
const sandbox = { exports: {}, console, Buffer, process: { env: {} }, require: (id) => {
  if (id === "wx-server-sdk") return cloud;
  if (id === "./_shared/v3-formal-receipt-fence") return { async assertFormalReceiptReady() {} };
  if (id === "./_shared/v3-auto-receipt") return { async autoReceiveV3Order(args) { receiptCall = args; state.orders[0].status = "RECEIVED"; } };
  return localRequire(id);
} };
vm.runInNewContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
const request = { action: "createOrder", clientRequestId: "r", addressId: "a", items: [{ productId: "p", quantity: 1 }], economicDomain: "V2", buyerUserId: "forged", buyerMemberId: "forged" };
async function main() {
  const lookupEmpty = await sandbox.exports.main({ action: "findMyOrderByRequest", clientRequestId: "r" }, context);
  assert.strictEqual(lookupEmpty.data.orderId, "");
  state.orders.push({ _id: "found", openid: "wx-u", clientRequestId: "r", economicDomain: "V3", buyerUserId: "u", buyerMemberId: "V3_MEMBER:u" });
  const lookupFound = await sandbox.exports.main({ action: "findMyOrderByRequest", clientRequestId: "r", openid: "forged" }, context);
  assert.strictEqual(lookupFound.data.orderId, "found");
  state.orders[0].buyerUserId = "other";
  assert.strictEqual((await sandbox.exports.main({ action: "findMyOrderByRequest", clientRequestId: "r" }, context)).code, "V3_ORDER_DOMAIN_MISMATCH");
  state.orders = [];
  assert.strictEqual((await sandbox.exports.main({ ...request, expectedGoodsAmountFen: 1 }, context)).code, "ORDER_PRICE_CHANGED");
  assert.strictEqual(state.orders.length, 0);
  checkoutProductId = "other";
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "INVALID_CHECKOUT_ITEMS");
  assert.strictEqual(state.orders.length, 0);
  checkoutProductId = "p";
  mixed = true;
  assert.strictEqual((await sandbox.exports.main({ ...request, items: [{ productId: "p", quantity: 1 }, { productId: "p2", quantity: 1 }] }, context)).code, "V3_MIXED_PACKAGE_NOT_READY");
  assert.strictEqual(state.orders.length, 0);
  mixed = false;
  invalidConfig = true;
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
  assert.strictEqual(state.orders.length, 0);
  invalidConfig = false;
  configuredPackage = true;
  const configured = await sandbox.exports.main(request, context);
  assert.strictEqual(configured.success, true);
  assert.strictEqual(state.orders[0].packagePolicyVersion, "V3_CONFIGURED_PACKAGE_1");
  assert.strictEqual(state.orders[0].items[0].rewardConfigSnapshot.directEligible, false);
  assert.strictEqual(state.orders[0].performanceConfigSnapshot.teamPerformanceEligible, false);
  state.orders = [];
  configuredPackage = false;
  checkoutAmount = 1;
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "INVALID_CHECKOUT_AMOUNT");
  assert.strictEqual(state.orders.length, 0);
  checkoutAmount = 995000;
  state.users[0].participantStatus = "INACTIVE";
  const response = await sandbox.exports.main(request, context);
  assert.strictEqual(response.success, true);
  assert.strictEqual(state.orders[0].economicDomain, "V3");
  assert.strictEqual(state.orders[0].buyerUserId, "u");
  assert.strictEqual(state.orders[0].buyerMemberId, "V3_MEMBER:u");
  assert.strictEqual((await sandbox.exports.main(request, context)).data.duplicated, true);
  assert.strictEqual((await sandbox.exports.main({ ...request, expectedGoodsAmountFen: 1 }, context)).code, "ORDER_REQUEST_MISMATCH");
  assert.strictEqual((await sandbox.exports.main({ ...request, addressId: "other" }, context)).code, "ORDER_REQUEST_MISMATCH");
  assert.strictEqual((await sandbox.exports.main({ ...request, items: [{ productId: "p", quantity: 2 }] }, context)).code, "ORDER_REQUEST_MISMATCH");
  state.addresses[0].detailAddress = "已修改地址";
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "ORDER_REQUEST_MISMATCH");
  delete state.addresses[0].detailAddress;
  const savedAddressId = state.orders[0].checkoutAddressId;
  delete state.orders[0].checkoutAddressId;
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "ORDER_RETRY_REVIEW_REQUIRED");
  state.orders[0].checkoutAddressId = savedAddressId;
  assert.strictEqual(state.orders.length, 1);
  state.orders = [];
  overlappingTransactionsReady = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Both checkout transactions must reach the commit barrier")), 1000);
    releaseOverlappingTransactions = () => { clearTimeout(timer); resolve(); };
  });
  const simultaneous = await Promise.all([sandbox.exports.main(request, context), sandbox.exports.main(request, context)]);
  overlappingTransactionsReady = undefined;
  assert.strictEqual(state.orders.length, 1, "primary key must prevent repeated inserts without a compound index");
  assert(simultaneous.every((result) => result.success && result.data.order._id === state.orders[0]._id));
  assert.deepStrictEqual(simultaneous.map((result) => result.data.duplicated).sort(), [false, true]);
  state.orders = [];
  transactionBehavior = "race";
  const concurrent = await sandbox.exports.main(request, context);
  assert.strictEqual(concurrent.success, true);
  assert.strictEqual(concurrent.data.duplicated, true);
  assert.strictEqual(concurrent.data.order._id, "concurrent");
  assert.strictEqual(state.orders.length, 1);
  state.orders = [];
  transactionBehavior = "price";
  assert.strictEqual((await sandbox.exports.main({ ...request, expectedGoodsAmountFen: 995000 }, context)).code, "ORDER_REQUEST_MISMATCH");
  assert.strictEqual(state.orders.length, 1);
  state.orders = [];
  transactionBehavior = "changed";
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "ORDER_REQUEST_MISMATCH");
  state.orders = [];
  transactionBehavior = "foreign";
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "V3_ORDER_DOMAIN_MISMATCH");
  state.orders = [];
  transactionBehavior = "missing";
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "INTERNAL_ERROR");
  assert.strictEqual(state.orders.length, 0);
  transactionBehavior = "conflict";
  assert.strictEqual((await sandbox.exports.main(request, context)).success, true);
  assert.strictEqual(state.orders.length, 1);
  state.orders[0].buyerMemberId = "V3_MEMBER:other";
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "V3_ORDER_DOMAIN_MISMATCH");
  state.orders = [{ _id: "old", openid: "wx-u", clientRequestId: "r" }];
  const history = structuredClone(state.orders);
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "V3_ORDER_DOMAIN_MISMATCH");
  assert.deepStrictEqual(state.orders, history);
  state.orders = [];
  state.v3InitialMemberIdentities = [];
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "V3_MEMBER_NOT_READY");
  assert.strictEqual(state.orders.length, 0);
  state.users[0].status = "disabled";
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "PARTICIPANT_INACTIVE");
  assert.strictEqual(state.orders.length, 0);
  state.users[0].status = "active";
  state.users.push({ _id: "duplicate", openid: "wx-u", status: "active" });
  assert.strictEqual((await sandbox.exports.main(request, context)).code, "USER_IDENTITY_AMBIGUOUS");
  assert.strictEqual((await sandbox.exports.main({ action: "getMyAgentInfo" }, context)).code, "USER_IDENTITY_AMBIGUOUS");
  assert.strictEqual(state.orders.length, 0);
  state.orders = [{ _id: "receipt", openid: "wx-u", economicDomain: "V3", status: "SHIPPED" }];
  const receipt = await sandbox.exports.main({ action: "confirmReceipt", orderId: "receipt", openid: "forged", namespace: "forged" }, context);
  assert.strictEqual(receipt.success, true);
  assert.strictEqual(receipt.data.order.status, "RECEIVED");
  assert.strictEqual(receiptCall.actor.id, "wx-u");
  assert.strictEqual(receiptCall.actor.type, "MEMBER");
  assert.strictEqual(receiptCall.runtimeContext, context);
  receiptCall = null;
  state.orders[0].openid = "other";
  assert.strictEqual((await sandbox.exports.main({ action: "confirmReceipt", orderId: "receipt" }, context)).code, "ORDER_FORBIDDEN");
  assert.strictEqual(receiptCall, null);
  assert.strictEqual((await sandbox.exports.main({ action: "confirmReceipt", orderId: "receipt" }, {})).code, "TEST_ENVIRONMENT_REQUIRED");
  const formalNamespace = "cloud1-d0gg4j781065160fc";
  Object.assign(sandbox.process.env, { TCB_ENV: formalNamespace, V3_FORMAL_ORDER_RELEASE: "enabled" });
  const formal = (event) => sandbox.exports.main(event, { namespace: formalNamespace });
  const formalRow = { economicDomain: "V3", fundDomain: "FORMAL", isTestData: false };
  state.orders = [
    { _id: "paid", openid: "wx-u", status: "PAID", ...formalRow },
    { _id: "old-refund", openid: "wx-u", status: "REFUNDING" },
    { _id: "old-received", openid: "wx-u", economicDomain: "V2", status: "RECEIVED" },
    { _id: "old-shipped", openid: "wx-u", status: "SHIPPED" },
    { _id: "old-pending", openid: "wx-u", status: "PENDING_PAYMENT", expiresAt: new Date(0) },
    { _id: "other-old", openid: "other", status: "RECEIVED" },
    { _id: "wrong-owner", openid: "other", status: "PAID", ...formalRow },
    { _id: "wrong-domain", openid: "wx-u", status: "PAID", economicDomain: "V3" },
    { _id: "test-order", openid: "wx-u", status: "REFUNDED", isTestData: true },
    { _id: "test-fund", openid: "wx-u", status: "REFUNDED", fundDomain: "TEST_SIMULATION" }
  ];
  const originalOrders = structuredClone(state.orders);
  const summary = (await formal({ action: "getMyOrderSummary", openid: "other" })).data;
  assert.equal(summary.formalOrderSummary, true);
  assert.equal(summary.counts.all, 1);
  assert.equal(summary.counts.PAID, 1);
  assert.equal(summary.counts.REFUND, 0);
  const listed = (await formal({ action: "listMyOrders", openid: "other" })).data;
  assert.equal(listed.total, summary.counts.all);
  assert.deepEqual(Array.from(listed.list, (row) => row._id), ["paid"]);
  assert.equal((await formal({ action: "listMyOrders", status: "REFUND" })).data.total, summary.counts.REFUND);
  const historical = (await formal({ action: "listMyOrders", historyOnly: true, openid: "other" })).data;
  assert.equal(historical.historyOnly, true);
  assert.equal(historical.total, 4);
  assert.deepEqual(Array.from(historical.list, (row) => row._id), ["old-refund", "old-received", "old-shipped", "old-pending"]);
  const refunds = (await formal({ action: "listMyOrders", historyOnly: true, status: "REFUND" })).data;
  assert.deepEqual(Array.from(refunds.list, (row) => row._id), ["old-refund"]);
  const oldPending = (await formal({ action: "listMyOrders", historyOnly: true, status: "PENDING_PAYMENT" })).data;
  assert.deepEqual(Array.from(oldPending.list, (row) => row.status), ["PENDING_PAYMENT"]);
  assert.equal((await formal({ action: "confirmReceipt", orderId: "old-shipped" })).code, "HISTORICAL_ORDER_READ_ONLY");
  assert.equal((await formal({ action: "getOrderDetail", orderId: "old-refund" })).data.order._id, "old-refund");
  assert.equal((await formal({ action: "getOrderDetail", orderId: "test-fund" })).code, "ORDER_NOT_FOUND");
  assert.equal((await formal({ action: "getOrderDetail", orderId: "wrong-owner" })).code, "ORDER_FORBIDDEN");
  assert.deepEqual(state.orders, originalOrders);
  const formalFund = { fundDomain: "FORMAL", isTestData: false };
  state.users = state.users.filter((row) => row._id !== "duplicate");
  state.systemSettings = [{ key: "v3FormalThirdPartyPayment", domain: "V3", ...formalFund, enabled: true,
    value: { qrCodeImage: `cloud://${formalNamespace}.fixture/merchant.png` } }];
  Object.assign(state.v3EconomicMembers[0], formalFund);
  state.v3InitialMemberIdentities = [{ ...formalFund, _id: "INITIAL_MEMBER:u", memberId: "V3_MEMBER:u", userId: "u",
    domain: "V3", type: "INITIAL_MEMBER", level: "MEMBER", effectiveAt: now, createdAt: now }];
  const formalOrder = await formal({ ...request, expectedGoodsAmountFen: 995000 });
  assert.equal(formalOrder.success, true, formalOrder.code);
  assert.equal(formalOrder.data.order.fundDomain, "FORMAL");
  assert.equal(formalOrder.data.order.status, "PENDING_PAYMENT");
  assert.equal(formalOrder.data.order.goodsAmountFen, 995000);
  console.log("V3 order economic domain tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
