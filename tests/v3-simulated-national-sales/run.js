const assert = require("assert");
const { recordV3SimulatedNationalSale } = require("../../cloudfunctions/shared/v3-simulated-national-sales");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const time = new Date("2026-10-31T16:00:00Z");
function initial() { return {
  orders: [{ _id: "o", economicDomain: "V3", businessBaseline: "V3-BUSINESS-BASELINE-20261031-REV2", status: "RECEIVED", buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", paymentReview: { status: "CONFIRMED" }, goodsAmountFen: 45000, payAmountFen: 45000, freightFen: 0, paidAt: new Date("2026-10-24T15:00:00Z"), shippedAt: new Date("2026-10-24T16:00:00Z"), packageCode: "MASK", receivedAt: time, items: [{ productType: "PACKAGE", priceFen: 45000, quantity: 1, subtotalFen: 45000 }] }],
  v3EconomicEvents: [{ _id: "ORDER_RECEIVED:o", domain: "V3", type: "ORDER_RECEIVED", baseline: "V3-BUSINESS-BASELINE-20261031-REV2", orderId: "o", buyerMemberId: "V3_MEMBER:b", buyerUserId: "b", packageCode: "MASK", amountFen: 45000, ancestorMemberIds: [], receivedAt: time }],
  v3SimulatedNationalSales: [], wallets: [{ _id: "history", availableFen: 123 }]
}; }
function memory(seed, failWrite = false) { let state = structuredClone(seed); return {
  serverDate: () => time, data: () => structuredClone(state), async runTransaction(fn) {
    const copy = structuredClone(state);
    const tx = { collection(name) { return {
      where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: (copy[name] || []).filter((r) => r._id === _id) }) }) }),
      add: async ({ data }) => { if (failWrite) throw new Error("simulated failure"); copy[name].push(data); }
    }; } };
    const result = await fn(tx); state = copy; return { result };
  }
}; }
async function main() {
  const db = memory(initial());
  const params = { db, eventId: "ORDER_RECEIVED:o", runtimeContext: context };
  await assert.rejects(recordV3SimulatedNationalSale({ db, eventId: params.eventId }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  const first = await recordV3SimulatedNationalSale(params);
  assert.strictEqual(first.amountFen, 45000);
  assert.strictEqual(first.month, "2026-11");
  assert.strictEqual(db.data().v3SimulatedNationalSales[0].fundDomain, "TEST_SIMULATION");
  assert.strictEqual((await recordV3SimulatedNationalSale(params)).reason, "ALREADY_PROCESSED");
  assert.strictEqual(db.data().v3SimulatedNationalSales.length, 1);
  assert.deepStrictEqual(db.data().wallets, initial().wallets);
  const inconsistent = db.data(); inconsistent.v3SimulatedNationalSales[0].receivedAt = new Date(time.getTime() - 1);
  await assert.rejects(recordV3SimulatedNationalSale({ ...params, db: memory(inconsistent) }), { code: "V3_N_SOURCE_INCONSISTENT" });
  for (const teamPerformanceEligible of [true, false]) {
    const sample = initial(), order = sample.orders[0], event = sample.v3EconomicEvents[0];
    const performance = { teamPerformanceEligible, agentUpgradeEligible: false, directRecruitEligible: false }, reward = { directEligible: false };
    order.packageCode = event.packageCode = "NEW_PACKAGE"; order.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
    order.performanceConfigSnapshot = event.performanceConfigSnapshot = { ...performance };
    order.rewardConfigSnapshot = event.rewardConfigSnapshot = { ...reward };
    Object.assign(order.items[0], { productId: "p", performanceConfigSnapshot: { ...performance }, rewardConfigSnapshot: { ...reward } });
    const testDb = memory(sample);
    assert.strictEqual((await recordV3SimulatedNationalSale({ ...params, db: testDb })).amountFen, 45000);
    assert.strictEqual((await recordV3SimulatedNationalSale({ ...params, db: testDb })).reason, "ALREADY_PROCESSED");
    order.items[0].performanceConfigSnapshot.teamPerformanceEligible = !teamPerformanceEligible;
    await assert.rejects(recordV3SimulatedNationalSale({ ...params, db: memory(sample) }), { code: "V3_N_ELIGIBILITY_UNCONFIRMED" });
  }
  const legacy = initial(); legacy.orders[0].economicDomain = "V2";
  await assert.rejects(recordV3SimulatedNationalSale({ ...params, db: memory(legacy) }), { code: "V3_N_SOURCE_INVALID" });
  const early = initial(); early.orders[0].shippedAt = new Date(time.getTime() - 7 * 86400000 + 1);
  await assert.rejects(recordV3SimulatedNationalSale({ ...params, db: memory(early) }), { code: "V3_N_SOURCE_INVALID" });
  const latePayment = initial(); latePayment.orders[0].paidAt = new Date(time.getTime() - 6 * 86400000);
  await assert.rejects(recordV3SimulatedNationalSale({ ...params, db: memory(latePayment) }), { code: "V3_N_SOURCE_INVALID" });
  const discount = initial(); discount.v3EconomicEvents[0].amountFen = discount.orders[0].goodsAmountFen = discount.orders[0].payAmountFen = 40000;
  await assert.rejects(recordV3SimulatedNationalSale({ ...params, db: memory(discount) }), { code: "V3_N_ELIGIBILITY_UNCONFIRMED" });
  const broken = memory(initial(), true);
  await assert.rejects(recordV3SimulatedNationalSale({ ...params, db: broken }), /simulated failure/);
  assert.strictEqual(broken.data().v3SimulatedNationalSales.length, 0);
  console.log("V3 simulated national sales tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
