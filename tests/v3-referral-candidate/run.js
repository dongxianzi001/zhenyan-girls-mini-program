const assert = require("assert");
const { setV3ReferralCandidate } = require("../../cloudfunctions/shared/v3-referral-candidate");
const now = new Date("2026-10-31T00:00:00Z");
function initial() {
  return {
    users: [{ _id: "buyer", openid: "wx-buyer", status: "active", referrerUserId: "legacy" }, { _id: "parent", inviteCode: "ABCDEFGH", status: "active" }],
    v3EconomicMembers: ["buyer", "parent"].map((id) => ({ _id: `V3_MEMBER:${id}`, domain: "V3", userId: id })),
    v3InitialMemberIdentities: ["buyer", "parent"].map((id) => ({ _id: `INITIAL_MEMBER:${id}`, domain: "V3", userId: id, memberId: `V3_MEMBER:${id}`, type: "INITIAL_MEMBER", level: "MEMBER", createdAt: now, effectiveAt: now })),
    v3ReferralCandidates: [], v3ReferralRelations: [], orders: [{ _id: "old", openid: "wx-buyer", status: "RECEIVED" }], referralCandidates: [{ _id: "history", userId: "buyer" }]
  };
}
function memory(seed) {
  let state = structuredClone(seed);
  return { command: { nin: (values) => ({ nin: values }) }, serverDate: () => now, data: () => structuredClone(state), async runTransaction(callback) {
    const copy = structuredClone(state);
    const tx = { collection(name) { return {
      where: (query) => ({ orderBy() { return this; }, limit: (limit) => ({ get: async () => ({ data: (copy[name] || []).filter((row) => Object.entries(query).every(([key, value]) =>
        value?.nin ? !value.nin.includes(row[key]) : row[key] === value)).slice(0, limit) }) }) }),
      doc: (id) => ({ update: async ({ data }) => Object.assign(copy[name].find((row) => row._id === id), data) }),
      add: async ({ data }) => { copy[name].push(data); }
    }; } };
    const result = await callback(tx); state = copy; return { result };
  } };
}
async function main() {
  const db = memory(initial());
  const params = { db, openid: "wx-buyer", inviteCode: "ABCDEFGH" };
  const previousStatus = initial();
  previousStatus.users[0].participantStatus = "INACTIVE";
  previousStatus.users[1].participantStatus = "INACTIVE";
  assert.strictEqual((await setV3ReferralCandidate({ ...params, db: memory(previousStatus) })).candidate.referrerUserId, "parent");
  const mutual = initial();
  mutual.v3ReferralCandidates.push({ _id: "V3_CANDIDATE:V3_MEMBER:parent", domain: "V3", memberId: "V3_MEMBER:parent", referrerMemberId: "V3_MEMBER:buyer" });
  await assert.rejects(setV3ReferralCandidate({ ...params, db: memory(mutual) }), { code: "V3_REFERRAL_CYCLE" });
  const disabled = initial(); disabled.users[1].status = "disabled";
  await assert.rejects(setV3ReferralCandidate({ ...params, db: memory(disabled) }), { code: "REFERRAL_INVITE_INACTIVE" });
  assert.strictEqual((await setV3ReferralCandidate(params)).candidate.referrerUserId, "parent");
  await setV3ReferralCandidate(params);
  assert.strictEqual(db.data().v3ReferralCandidates.length, 1);
  assert.strictEqual(db.data().v3ReferralCandidates[0].referrerMemberId, "V3_MEMBER:parent");
  assert.deepStrictEqual(db.data().v3EconomicMembers.find((member) => member.userId === "buyer").referralFenceAt, now);
  assert.deepStrictEqual(db.data().referralCandidates, initial().referralCandidates);
  for (const status of ["PAID", "RECEIVED", "REFUNDED"]) {
    const historical = initial();
    historical.orders[0].status = status;
    const historicalDb = memory(historical);
    const accepted = await setV3ReferralCandidate({ ...params, db: historicalDb });
    assert.strictEqual(accepted.candidate.referrerUserId, "parent", `V2 ${status} must not close the V3 invite window`);
    assert.deepStrictEqual(historicalDb.data().orders, historical.orders);
    assert.deepStrictEqual(historicalDb.data().referralCandidates, historical.referralCandidates);
    assert.deepStrictEqual(historicalDb.data().v3ReferralRelations, []);
  }
  const other = initial();
  other.users.push({ _id: "other", inviteCode: "OTHER123", status: "active" });
  other.v3EconomicMembers.push({ _id: "V3_MEMBER:other", domain: "V3", userId: "other" });
  other.v3InitialMemberIdentities.push({ _id: "INITIAL_MEMBER:other", domain: "V3", userId: "other", memberId: "V3_MEMBER:other", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: now, effectiveAt: now });
  const sharedDb = memory(other);
  await setV3ReferralCandidate({ ...params, db: sharedDb });
  const preserved = await setV3ReferralCandidate({ ...params, db: sharedDb, inviteCode: "OTHER123", preserveExisting: true });
  assert.strictEqual(preserved.reason, "CANDIDATE_EXISTS");
  assert.strictEqual(sharedDb.data().v3ReferralCandidates[0].referrerMemberId, "V3_MEMBER:parent");
  await setV3ReferralCandidate({ ...params, db: sharedDb, inviteCode: "OTHER123" });
  assert.strictEqual(sharedDb.data().v3ReferralCandidates.length, 1);
  assert.strictEqual(sharedDb.data().v3ReferralCandidates[0].referrerMemberId, "V3_MEMBER:other");
  assert.strictEqual(sharedDb.data().v3ReferralRelations.length, 0);
  for (const status of ["PAID", "SHIPPED"]) {
    const pendingReceipt = initial();
    pendingReceipt.orders.push({ economicDomain: "V3", buyerMemberId: "V3_MEMBER:buyer", status });
    const pendingDb = memory(pendingReceipt);
    assert.strictEqual((await setV3ReferralCandidate({ ...params, db: pendingDb })).candidate.referrerUserId, "parent");
    assert.strictEqual(pendingDb.data().v3ReferralRelations.length, 0);
  }
  const self = initial(); self.users[0].inviteCode = "ABCDEFGH"; self.users.pop();
  await assert.rejects(setV3ReferralCandidate({ ...params, db: memory(self) }), { code: "REFERRAL_SELF_NOT_ALLOWED" });
  const cycle = initial(); cycle.v3EconomicMembers[1].referrerMemberId = "V3_MEMBER:buyer";
  await assert.rejects(setV3ReferralCandidate({ ...params, db: memory(cycle) }), { code: "V3_REFERRAL_CYCLE" });
  const ambiguous = initial(); ambiguous.users.push({ _id: "dupe", openid: "wx-buyer" });
  await assert.rejects(setV3ReferralCandidate({ ...params, db: memory(ambiguous) }), { code: "USER_IDENTITY_AMBIGUOUS" });
  const received = initial(); received.orders.push({ economicDomain: "V3", buyerMemberId: "V3_MEMBER:buyer", status: "RECEIVED" });
  await assert.rejects(setV3ReferralCandidate({ ...params, db: memory(received) }), { code: "INVITE_WINDOW_CLOSED" });
  for (const flags of [{ fundDomain: "FORMAL" }, { isTestData: false }]) {
    const mixed = initial();
    mixed.orders.push({ ...received.orders.at(-1), ...flags });
    const mixedDb = memory(mixed);
    assert.strictEqual((await setV3ReferralCandidate({ ...params, db: mixedDb })).candidate.referrerUserId, "parent");
    assert.deepStrictEqual(mixedDb.data().orders, mixed.orders);
  }
  const noProof = initial(); noProof.v3InitialMemberIdentities.pop();
  await assert.rejects(setV3ReferralCandidate({ ...params, db: memory(noProof) }), { code: "V3_MEMBER_NOT_READY" });
  const bound = initial(); bound.v3EconomicMembers[0].referrerMemberId = "V3_MEMBER:parent";
  await assert.rejects(setV3ReferralCandidate({ ...params, db: memory(bound) }), { code: "V3_REFERRAL_INCONSISTENT" });
  bound.v3ReferralRelations.push({ _id: "V3_RELATION:V3_MEMBER:buyer", domain: "V3",
    memberId: "V3_MEMBER:buyer", referrerMemberId: "V3_MEMBER:parent" });
  await assert.rejects(setV3ReferralCandidate({ ...params, db: memory(bound) }), { code: "REFERRAL_ALREADY_BOUND" });
  console.log("V3 referral candidate transaction tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
