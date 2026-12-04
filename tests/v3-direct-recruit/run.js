const assert = require("assert");
const { recordV3DirectRecruit } = require("../../cloudfunctions/shared/v3-direct-recruit");
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const baseline = "V3-BUSINESS-BASELINE-20261031-REV2";
function seed() {
  const records = [
    ["earlier", "PRINCIPAL", 995000, new Date("2026-10-31T15:59:59Z"), true],
    ["later", "PARTNER", 1990000, new Date("2026-11-01T00:00:00Z"), true],
    ["mask", "MASK", 45000, new Date("2026-10-31T14:00:00Z"), false]
  ];
  return {
    orders: records.map(([id, code, amount, receivedAt]) => ({ _id: id, economicDomain: "V3", businessBaseline: baseline, status: "RECEIVED", buyerUserId: "b", buyerMemberId: "V3_MEMBER:b", paymentReview: { status: "CONFIRMED" }, goodsAmountFen: amount, payAmountFen: amount, freightFen: 0, paidAt: new Date(receivedAt.getTime() - 9 * 86400000), shippedAt: new Date(receivedAt.getTime() - 8 * 86400000), packageCode: code, receivedAt, items: [{ productType: "PACKAGE", priceFen: amount, quantity: 1, subtotalFen: amount }] })),
    v3EconomicEvents: records.map(([id, code, amount, receivedAt, qualifies]) => ({ _id: `ORDER_RECEIVED:${id}`, orderId: id, type: "ORDER_RECEIVED", domain: "V3", baseline, buyerUserId: "b", buyerMemberId: "V3_MEMBER:b", ancestorMemberIds: ["V3_MEMBER:a"], receivedAt, amountFen: amount, packageCode: code, performanceConfigSnapshot: { directRecruitEligible: qualifies } })),
    v3EconomicMembers: [{ _id: "V3_MEMBER:b", domain: "V3", userId: "b", referrerMemberId: "V3_MEMBER:a" }, { _id: "V3_MEMBER:a", domain: "V3", userId: "a" }],
    v3InitialMemberIdentities: ["a", "b"].map((id) => ({ _id: `INITIAL_MEMBER:${id}`, domain: "V3", userId: id, memberId: `V3_MEMBER:${id}`, type: "INITIAL_MEMBER", level: "MEMBER", createdAt: new Date("2026-10-01Z"), effectiveAt: new Date("2026-10-01Z") })),
    v3ReferralRelations: [{ _id: "V3_RELATION:V3_MEMBER:b", domain: "V3", memberId: "V3_MEMBER:b", referrerMemberId: "V3_MEMBER:a" }],
    v3DirectRecruitQualifications: []
  };
}
function memory(data) {
  let state = structuredClone(data);
  return { data: () => structuredClone(state), serverDate: () => new Date(), async runTransaction(fn) {
    const copy = structuredClone(state);
    const tx = { collection(name) { return {
      where: (criteria) => ({ limit: () => ({ get: async () => ({ data: (copy[name] || []).filter((row) => row._id === criteria._id) }) }) }),
      doc: (id) => ({ update: async ({ data: value }) => Object.assign(copy[name].find((row) => row._id === id), value) }),
      add: async ({ data: value }) => { if (copy[name].some((row) => row._id === value._id)) throw new Error("duplicate key"); copy[name].push(value); }
    }; } };
    const result = await fn(tx); state = copy; return { result };
  } };
}
async function main() {
  const db = memory(seed());
  const process = (id) => recordV3DirectRecruit({ db, eventId: `ORDER_RECEIVED:${id}`, runtimeContext: context });
  await assert.rejects(recordV3DirectRecruit({ db, eventId: "ORDER_RECEIVED:later" }), { code: "TEST_ENVIRONMENT_REQUIRED" });
  assert.strictEqual((await process("mask")).reason, "PACKAGE_NOT_ELIGIBLE");
  assert.strictEqual((await process("later")).recorded, true);
  assert.strictEqual((await process("earlier")).correctedEarlierEvent, true);
  assert.strictEqual((await process("later")).reason, "ALREADY_QUALIFIED");
  assert.strictEqual((await process("earlier")).reason, "ALREADY_QUALIFIED");
  assert.strictEqual(db.data().v3DirectRecruitQualifications.length, 1);
  assert.strictEqual(db.data().v3DirectRecruitQualifications[0].eventId, "ORDER_RECEIVED:earlier");
  for (const field of ["early", "unpaid", "freight"]) {
    const bad = seed();
    if (field === "early") bad.orders[0].shippedAt = new Date(bad.orders[0].receivedAt.getTime() - 1000);
    if (field === "unpaid") bad.orders[0].paidAt = new Date(bad.orders[0].shippedAt.getTime() + 1000);
    if (field === "freight") bad.orders[0].freightFen = 1;
    const badDb = memory(bad);
    await assert.rejects(recordV3DirectRecruit({ db: badDb, eventId: "ORDER_RECEIVED:earlier", runtimeContext: context }), { code: "V3_RECRUIT_SOURCE_INVALID" });
    assert.strictEqual(badDb.data().v3DirectRecruitQualifications.length, 0);
  }
  const invalid = seed(); invalid.v3ReferralRelations[0].referrerMemberId = "V3_MEMBER:other";
  await assert.rejects(recordV3DirectRecruit({ db: memory(invalid), eventId: "ORDER_RECEIVED:earlier", runtimeContext: context }), { code: "V3_RECRUIT_RELATION_INVALID" });
  invalid.v3EconomicEvents[0].performanceConfigSnapshot.directRecruitEligible = false;
  await assert.rejects(recordV3DirectRecruit({ db: memory(invalid), eventId: "ORDER_RECEIVED:earlier", runtimeContext: context }), { code: "V3_RECRUIT_ELIGIBILITY_UNCONFIRMED" });
  function configured(eligible) {
    const data = seed();
    const order = data.orders[0];
    const event = data.v3EconomicEvents[0];
    const reward = { directEligible: true };
    const performance = { directRecruitEligible: eligible, agentUpgradeEligible: true, teamPerformanceEligible: true };
    order.packageCode = event.packageCode = "NEW_PACKAGE";
    order.packagePolicyVersion = "V3_CONFIGURED_PACKAGE_1";
    order.rewardConfigSnapshot = event.rewardConfigSnapshot = { ...reward };
    order.performanceConfigSnapshot = event.performanceConfigSnapshot = { ...performance };
    Object.assign(order.items[0], { productId: "test-product", rewardConfigSnapshot: { ...reward }, performanceConfigSnapshot: { ...performance } });
    return data;
  }
  const eligibleDb = memory(configured(true));
  const eligibleArgs = { db: eligibleDb, eventId: "ORDER_RECEIVED:earlier", runtimeContext: context };
  assert.strictEqual((await recordV3DirectRecruit(eligibleArgs)).recorded, true);
  assert.strictEqual((await recordV3DirectRecruit(eligibleArgs)).reason, "ALREADY_QUALIFIED");
  assert.strictEqual(eligibleDb.data().v3DirectRecruitQualifications.length, 1);
  const excludedDb = memory(configured(false));
  assert.strictEqual((await recordV3DirectRecruit({ ...eligibleArgs, db: excludedDb })).reason, "PACKAGE_NOT_ELIGIBLE");
  assert.strictEqual(excludedDb.data().v3DirectRecruitQualifications.length, 0);
  const mismatched = configured(true); mismatched.orders[0].items[0].performanceConfigSnapshot.directRecruitEligible = false;
  await assert.rejects(recordV3DirectRecruit({ ...eligibleArgs, db: memory(mismatched) }), { code: "V3_RECRUIT_ELIGIBILITY_UNCONFIRMED" });
  const unversioned = configured(true); delete unversioned.orders[0].packagePolicyVersion;
  await assert.rejects(recordV3DirectRecruit({ ...eligibleArgs, db: memory(unversioned) }), { code: "V3_RECRUIT_ELIGIBILITY_UNCONFIRMED" });
  console.log("V3 direct recruit qualification tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
