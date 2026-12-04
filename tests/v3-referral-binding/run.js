const assert = require("assert");
const { bindV3ReferralAtReceipt } = require("../../cloudfunctions/shared/v3-referral-binding");
const now = new Date("2026-10-31T01:00:00Z");
const member = (id, parent) => ({ _id: `V3_MEMBER:${id}`, userId: id, domain: "V3", ...(parent ? { referrerMemberId: `V3_MEMBER:${parent}` } : {}) });
const initial = () => ({ orders: [{ _id: "o", economicDomain: "V3", status: "RECEIVED", receivedAt: now, buyerMemberId: "V3_MEMBER:b", buyerUserId: "b" }],
  v3EconomicMembers: [member("a"), member("b")],
  v3InitialMemberIdentities: ["a", "b"].map((id) => ({ _id: `INITIAL_MEMBER:${id}`, memberId: `V3_MEMBER:${id}`, userId: id, domain: "V3", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: now, effectiveAt: now })),
  v3ReferralCandidates: [{ _id: "V3_CANDIDATE:V3_MEMBER:b", domain: "V3", memberId: "V3_MEMBER:b", referrerMemberId: "V3_MEMBER:a", createdAt: now, updatedAt: now }], v3ReferralRelations: [] });
function memory(seed, failWrite = false) {
  let state = structuredClone(seed);
  return { data: () => structuredClone(state), async run() {
    const copy = structuredClone(state);
    const transaction = { collection(name) { return {
      where: (filter) => ({ limit: (count) => ({ get: async () => ({ data: (copy[name] || []).filter(row => Object.entries(filter).every(([key, value]) => row[key] === value)).slice(0, count) }) }) }),
      doc: (id) => ({ update: async ({ data }) => { Object.assign(copy[name].find((row) => row._id === id), data); } }),
      add: async ({ data }) => { if (failWrite) throw new Error("write failed"); copy[name].push(data); }
    }; } };
    const result = await bindV3ReferralAtReceipt({ transaction, db: { serverDate: () => now }, orderId: "o" });
    state = copy; return result;
  } };
}
async function main() {
  const db = memory(initial());
  assert.strictEqual((await db.run()).bound, true);
  assert.strictEqual((await db.run()).reason, "ALREADY_BOUND");
  assert.strictEqual(db.data().v3ReferralRelations.length, 1);
  assert.strictEqual(db.data().v3EconomicMembers.find((m) => m._id === "V3_MEMBER:b").referrerMemberId, "V3_MEMBER:a");
  const cycle = initial(); cycle.v3EconomicMembers[0].referrerMemberId = "V3_MEMBER:b";
  await assert.rejects(memory(cycle).run(), { code: "V3_REFERRAL_CYCLE" });
  const wrongDomain = initial(); wrongDomain.orders[0].economicDomain = "V2";
  await assert.rejects(memory(wrongDomain).run(), { code: "V3_RECEIPT_INVALID" });
  const unpaid = initial(); unpaid.orders[0].status = "SHIPPED";
  await assert.rejects(memory(unpaid).run(), { code: "V3_RECEIPT_INVALID" });
  const secondReceipt = initial();
  secondReceipt.orders.push({ ...secondReceipt.orders[0], _id: "earlier-receipt" });
  await assert.rejects(memory(secondReceipt).run(), { code: "REFERRAL_RECEIPT_REVIEW_REQUIRED" });
  const missing = initial(); missing.v3ReferralCandidates = [];
  const missingDb = memory(missing);
  assert.strictEqual((await missingDb.run()).reason, "NO_CANDIDATE");
  assert.deepStrictEqual(missingDb.data().v3EconomicMembers.find((m) => m.userId === "b").referralFenceAt, now);
  const future = initial(); future.v3ReferralCandidates[0].createdAt = new Date(now.getTime() + 1);
  await assert.rejects(memory(future).run(), { code: "V3_REFERRAL_CANDIDATE_INVALID" });
  const changedAfter = initial(); changedAfter.v3ReferralCandidates[0].updatedAt = new Date(now.getTime() + 1);
  await assert.rejects(memory(changedAfter).run(), { code: "V3_REFERRAL_CANDIDATE_INVALID" });
  const noProof = initial(); noProof.v3InitialMemberIdentities.pop();
  await assert.rejects(memory(noProof).run(), { code: "V3_REFERRAL_MEMBER_INVALID" });
  for (const userId of ["a", "b"]) {
    for (const [field, value] of [["createdAt", new Date(NaN)], ["effectiveAt", "2026-10-31"], ["effectiveAt", new Date(now.getTime() + 1)]]) {
      const invalid = initial();
      invalid.v3InitialMemberIdentities.find((proof) => proof.userId === userId)[field] = value;
      const invalidDb = memory(invalid);
      await assert.rejects(invalidDb.run(), { code: "V3_REFERRAL_MEMBER_INVALID" });
      assert.strictEqual(invalidDb.data().v3ReferralRelations.length, 0);
      assert.strictEqual(invalidDb.data().v3EconomicMembers.find((m) => m.userId === "b").referrerMemberId, undefined);
    }
  }
  const invalidWithoutCandidate = initial(); invalidWithoutCandidate.v3ReferralCandidates = [];
  invalidWithoutCandidate.v3InitialMemberIdentities[1].effectiveAt = new Date(now.getTime() + 1);
  const invalidWithoutCandidateDb = memory(invalidWithoutCandidate);
  await assert.rejects(invalidWithoutCandidateDb.run(), { code: "V3_REFERRAL_MEMBER_INVALID" });
  assert.strictEqual(invalidWithoutCandidateDb.data().v3EconomicMembers[1].referralFenceAt, undefined);
  const failure = memory(initial(), true);
  await assert.rejects(failure.run(), /write failed/);
  assert.strictEqual(failure.data().v3EconomicMembers[1].referrerMemberId, undefined);
  assert.strictEqual(failure.data().v3ReferralRelations.length, 0);
  console.log("V3 referral binding transaction tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
