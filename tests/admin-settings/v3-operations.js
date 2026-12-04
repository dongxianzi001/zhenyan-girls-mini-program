const assert = require("node:assert/strict");
const { database } = require("../v3-weekly-source-scan/run");
const { getV3OperationsSettings, saveV3OperationsSettings, listV3SettingsAudit } = require("../../cloudfunctions/adminProductApi/v3-operations-settings");
const { listV3RewardSources, getV3PromotionResults } = require("../../cloudfunctions/adminRewardApi/v3-operations-reports");
const { proofRef, storePayoutProof, readPayoutProof } = require("../../cloudfunctions/adminRewardApi/v3-payout-proof");

const formal = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const simulated = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true };
const env = "cloud1-d0gg4j781065160fc";
const tag = "V3_FORMAL_WITHDRAW_RULES";
const time = new Date("2026-10-31T16:00:00Z");
const actor = { uid: "test-admin-identifier" };
const team = { ...formal, _id: "team-credit-1", type: "TEAM", status: "SETTLED", sourceId: "ORDER_RECEIVED:order-1",
  beneficiaryMemberId: "V3_MEMBER:team-member", amountFen: 300, settledAt: time };
const testTeam = { ...simulated, ...{ _id: "test-team-credit-1", type: "TEAM", status: "SIMULATED_POSTED",
  eventId: "ORDER_RECEIVED:test-order-1", beneficiaryMemberId: "V3_MEMBER:test-member", amountFen: 300, createdAt: time } };

function matches(row, scope) {
  return Object.entries(scope).every(([key, value]) => {
    if (value?.in) return value.in.includes(row[key]);
    if (value?.nin) return !value.nin.includes(row[key]);
    if (value instanceof Date) return row[key]?.getTime() === value.getTime();
    return row[key] === value;
  });
}

async function main() {
  const state = {
    systemSettings: [{ _id: "legacy-threshold", key: "lowStockThreshold", value: 7 },
      { ...formal, _id: tag, enabled: true },
      { ...formal, _id: "payment", key: "v3FormalThirdPartyPayment", enabled: true,
        value: { qrCodeImage: `cloud://${env}.bucket/legacy/qr.png`, instructions: "原付款说明" } },
      { _id: "legacy-payment", key: "thirdPartyPayment", value: { qrCodeImage: "legacy" } },
      { _id: "admins", key: "adminUids", value: [actor.uid] }],
    adminAuditLogs: [],
    v3FormalSettlementCredits: [team, { ...team, _id: "misflagged", ...simulated }],
    v3SimulatedWeeklyPosted: [testTeam, team],
    v3FormalPeerAccruals: [{ ...formal, _id: "peer-1", type: "PEER", status: "ACCRUED", sourceTeamId: team._id,
      beneficiaryMemberId: "V3_MEMBER:peer-member", month: "2026-11", amountFen: 120, createdAt: time }],
    v3MonthlyPromotionRuns: [{ ...formal, _id: "V3_PROMOTION_RUN:2026-11", effectiveAt: time,
      effectiveMonth: "2026-11", status: "COMPLETE", planCount: 1, manualGrantIds: [], completedAt: time }],
    v3GradeEvents: [{ ...formal, _id: "v3-grade", source: "AUTO", memberId: "V3_MEMBER:member",
      outcome: "APPLIED", fromLevel: "MEMBER", toLevel: "DISTRICT", effectiveAt: time, createdAt: time }]
  };
  const backing = database(state);
  const db = { ...backing, command: { ...backing.command, in: (values) => ({ in: values }), nin: (values) => ({ nin: values }),
    set: (value) => value },
  collection(name) { return { where(scope) {
    let limit = 20, offset = 0;
    const matched = () => (state[name] || []).filter((row) => matches(row, scope));
    return { count: async () => ({ total: matched().length }), orderBy() { return this; }, skip(value) { offset = value; return this; },
      limit(value) { limit = value; return this; }, get: async () => ({ data: matched().slice(offset, offset + limit) }) };
  } }; } };
  const settings = await getV3OperationsSettings(db, true);
  assert.equal(settings.withdrawEnabled, true);
  assert.equal(settings.minimumAmountFen, 10000);
  assert.equal(settings.pcAdminCount, 1);
  assert(!JSON.stringify(settings).includes(actor.uid));
  await assert.rejects(saveV3OperationsSettings(db, true, { changes: { minimumAmountFen: 1 }, expected: { minimumAmountFen: 10000 } }, actor),
    { code: "INVALID_REQUEST" });
  await assert.rejects(saveV3OperationsSettings(db, true, { changes: { qrCodeImage: "cloud://other.bucket/payment-qrs/1_a.png" },
    expected: { qrCodeImage: settings.qrCodeImage } }, actor), { code: "INVALID_PAYMENT_QR" });
  const change = { changes: { lowStockThreshold: 8, withdrawEnabled: false, instructions: "新付款说明" },
    expected: { lowStockThreshold: 5, withdrawEnabled: true, instructions: settings.instructions } };
  const updated = await saveV3OperationsSettings(db, true, change, actor);
  assert.equal(updated.withdrawEnabled, false);
  assert.equal(updated.lowStockThreshold, 8);
  assert.equal(updated.instructions, "新付款说明");
  await saveV3OperationsSettings(db, true, change, actor);
  assert.equal((await listV3SettingsAudit(db, true, 1)).total, 1);
  await assert.rejects(saveV3OperationsSettings(db, true, { changes: { lowStockThreshold: 9 },
    expected: { lowStockThreshold: 5 } }, actor), { code: "SETTINGS_CHANGED" });
  const testDb = database({ systemSettings: [], adminAuditLogs: [] });
  assert.equal((await saveV3OperationsSettings(testDb, false, { changes: { withdrawEnabled: true },
    expected: { withdrawEnabled: false } }, actor)).formal, false);
  assert.equal(state.systemSettings.find((row) => row._id === "legacy-threshold").value, 7);
  assert.equal(state.systemSettings.find((row) => row._id === "legacy-payment").value.qrCodeImage, "legacy");

  const snapshot = structuredClone(state);
  const rewards = await listV3RewardSources(db, { type: "TEAM", page: 1 }, true);
  assert.deepEqual(rewards.list.map((row) => [row.userId, row.orderId]), [["team-member", "order-1"]]);
  assert.deepEqual((await listV3RewardSources(db, { type: "TEAM", page: 1 }, false)).list.map((row) => row.orderId), ["test-order-1"]);
  const peer = await listV3RewardSources(db, { type: "PEER", page: 1, orderId: "order-1", userId: "peer-member" }, true);
  assert.deepEqual(peer.list.map((row) => [row.orderId, row.amountFen, row.status]), [["order-1", 120, "ACCRUED"]]);
  assert.equal((await listV3RewardSources(db, { type: "PEER", page: 1, orderId: "other" }, true)).total, 0);
  assert.equal((await getV3PromotionResults(db, { month: "2026-11", page: 1 }, true)).list[0].outcome, "APPLIED");
  assert.equal((await getV3PromotionResults(db, { month: "2026-11", page: 1 }, false)).run, null);
  assert.deepEqual(state, snapshot);

  const previous = process.env.V3_FORMAL_BANK_CARD_KEY;
  try {
    process.env.V3_FORMAL_BANK_CARD_KEY = "ab".repeat(32);
    let uploadCount = 0;
    const files = new Map();
    const cloud = { async uploadFile({ cloudPath, fileContent }) {
      uploadCount++;
      const fileID = `cloud://${env}.bucket/${cloudPath}`;
      files.set(fileID, fileContent);
      return { fileID };
    }, async downloadFile({ fileID }) { return { fileContent: files.get(fileID) }; } };
    const payout = { _id: "withdraw-1", userId: "buyer", status: "PAYING" };
    const base64 = Buffer.from("89504e470d0a1a0a00112233", "hex").toString("base64");
    await assert.rejects(storePayoutProof(cloud, payout, base64, "image/jpeg"), { code: "INVALID_PAYMENT_PROOF_IMAGE" });
    const evidenceRef = await storePayoutProof(cloud, payout, base64, "image/png");
    const paid = { ...payout, evidenceRef, status: "PAID" };
    assert.equal(proofRef({ ...paid, _id: "other" }), "");
    assert.doesNotMatch(files.get(proofRef(paid)).toString(), new RegExp(base64));
    assert.equal(await storePayoutProof(cloud, paid, base64, "image/png"), evidenceRef);
    assert.equal(uploadCount, 1);
    assert.deepEqual(await readPayoutProof(cloud, paid), { base64, mimeType: "image/png" });
    await assert.rejects(readPayoutProof(cloud, { ...paid, userId: "other" }), { code: "BANK_CARD_SCOPE_INVALID" });
  } finally {
    if (previous === undefined) delete process.env.V3_FORMAL_BANK_CARD_KEY;
    else process.env.V3_FORMAL_BANK_CARD_KEY = previous;
  }
  console.log("V3 admin operations: settings isolation, stale updates, reward source trace, promotion results and proof encryption passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
