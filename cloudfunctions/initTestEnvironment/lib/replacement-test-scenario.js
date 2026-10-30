const {
  PREPARE_REPLACEMENT_CONFIRMATION,
  REPLACEMENT_TEST_NAMESPACE,
  assertTestEnvironment,
  environmentError
} = require("./constants");

const IDS = Object.freeze({ C: "TEST_REPL_C", D: "TEST_REPL_D", E: "TEST_REPL_E" });
const PURPOSE = "REPLACEMENT_FLOW";

async function findOne(collection, query) {
  const result = await collection.where(query).limit(1).get();
  return result.data[0] || null;
}

function marked(data) {
  return Object.assign({}, data, { isTestData: true, seedNamespace: REPLACEMENT_TEST_NAMESPACE, testPurpose: PURPOSE });
}

function assertExpected(existing, expected, fields) {
  if (existing.seedNamespace !== REPLACEMENT_TEST_NAMESPACE || existing.isTestData !== true
    || fields.some((field) => existing[field] !== expected[field])) {
    throw environmentError("REPLACEMENT_TEST_SCENARIO_CONFLICT", `Existing TEST document conflicts with ${expected._id}`);
  }
}

async function ensureDocument(transaction, collectionName, document, fields) {
  const existing = await findOne(transaction.collection(collectionName), { _id: document._id });
  if (existing) {
    assertExpected(existing, document, fields);
    return "alreadyExists";
  }
  await transaction.collection(collectionName).add({ data: document });
  return "created";
}

function user(id, nickname, inviteCode, identityLevel, referrerUserId, now) {
  return marked({
    _id: id,
    openid: `TEST_NON_WECHAT_${id}`,
    authIdentityKind: "TEST_NON_WECHAT",
    nickname,
    inviteCode,
    avatarUrl: "",
    phone: "",
    status: "active",
    participantStatus: "ACTIVE",
    identityLevel,
    settlementLevel: identityLevel,
    referrerUserId,
    referralBoundAt: referrerUserId ? now : null,
    createdAt: now,
    updatedAt: now
  });
}

function scenarioDocuments(db, anchorUserId) {
  const now = db.serverDate();
  return {
    users: [
      user(IDS.C, "【TEST】原成员C", "TESTREPLC", "DISTRICT", anchorUserId, now),
      user(IDS.D, "【TEST】历史下级D", "TESTREPLD", "MEMBER", IDS.C, now),
      user(IDS.E, "【TEST】新成员E", "TESTREPLE", "MEMBER", null, now)
    ],
    referralRelations: [
      marked({ _id: "TEST_REPL_REL_C", userId: IDS.C, referrerUserId: anchorUserId, source: "TEST_SCENARIO_SETUP", bindSource: "TEST_SCENARIO_SETUP", boundAt: now, createdAt: now }),
      marked({ _id: "TEST_REPL_REL_D", userId: IDS.D, referrerUserId: IDS.C, source: "TEST_SCENARIO_SETUP", bindSource: "TEST_SCENARIO_SETUP", boundAt: now, createdAt: now })
    ],
    performanceRecords: [
      marked({ _id: "TEST_REPL_PERFORMANCE_C", orderId: "TEST_REPL_HISTORY_REFERENCE", orderNo: "TEST_REPL_HISTORY_REFERENCE", buyerUserId: IDS.C, performanceFen: 10000, payAmountFen: 10000, directReferrerUserId: "", ancestorUserIds: [], periodKey: "2026-Q3", performanceType: "TEST_HISTORY", completedAt: now, createdAt: now })
    ],
    rewardLedgers: [
      marked({ _id: "TEST_REPL_LEDGER_C", idempotencyKey: "TEST:REPLACEMENT:HISTORY:C", userId: IDS.C, rewardType: "TEST_REPLACEMENT_HISTORY_REWARD", amountFen: 1000, status: "PENDING", description: "【TEST】顶替前历史奖励", createdAt: now, updatedAt: now })
    ],
    directRewardSequences: [
      marked({ _id: IDS.C, userId: IDS.C, directEligibleOrderCount: 2, createdAt: now, updatedAt: now })
    ]
  };
}

async function assertScenarioUnused(transaction, anchorUserId) {
  const original = await findOne(transaction.collection("users"), { _id: IDS.C });
  const replacement = await findOne(transaction.collection("users"), { _id: IDS.E });
  const replacementRelation = await findOne(transaction.collection("referralRelations"), { userId: IDS.E });
  const replacementRecord = await findOne(transaction.collection("replacementRecords"), { originalUserId: IDS.C, replacementUserId: IDS.E });
  if ((original && original.participantStatus === "INACTIVE")
    || (replacement && replacement.referrerUserId)
    || replacementRelation
    || replacementRecord) {
    throw environmentError("SCENARIO_ALREADY_USED", "Replacement TEST scenario has already entered the formal replacement flow");
  }
}

function normalizeAnchorUserId(value) {
  return String(value || "").trim();
}

async function prepareReplacementTestScenario({ db, envId, confirmation, anchorUserId }) {
  assertTestEnvironment(envId);
  if (confirmation !== PREPARE_REPLACEMENT_CONFIRMATION) {
    throw environmentError("REPLACEMENT_TEST_CONFIRMATION_REQUIRED", `Confirmation phrase required: ${PREPARE_REPLACEMENT_CONFIRMATION}`);
  }
  const anchorId = normalizeAnchorUserId(anchorUserId);
  if (!anchorId) throw environmentError("REPLACEMENT_TEST_ANCHOR_REQUIRED", "A real TEST anchor user is required");
  if (Object.values(IDS).includes(anchorId)) throw environmentError("INVALID_REPLACEMENT_TEST_ANCHOR", "Fixture users cannot be used as the replacement scenario anchor");
  const result = await db.runTransaction(async (transaction) => {
    const anchor = await findOne(transaction.collection("users"), { _id: anchorId });
    if (!anchor) throw environmentError("REPLACEMENT_TEST_ANCHOR_NOT_FOUND", "The TEST anchor user does not exist");
    if (anchor.participantStatus !== "ACTIVE") throw environmentError("REPLACEMENT_TEST_ANCHOR_INACTIVE", "The TEST anchor user is inactive");
    if (!String(anchor.openid || "").trim() || anchor.isTestData === true) throw environmentError("REPLACEMENT_TEST_ANCHOR_NOT_REAL", "The replacement scenario anchor must be a real TEST WeChat user");
    await assertScenarioUnused(transaction, anchorId);
    const documents = scenarioDocuments(db, anchorId);
    const summary = { created: 0, alreadyExists: 0 };
    const fields = {
      users: ["openid", "inviteCode", "participantStatus", "identityLevel", "referrerUserId"],
      referralRelations: ["userId", "referrerUserId", "bindSource"],
      performanceRecords: ["orderId", "buyerUserId", "performanceFen"],
      rewardLedgers: ["idempotencyKey", "userId", "amountFen"],
      directRewardSequences: ["userId", "directEligibleOrderCount"]
    };
    for (const [collectionName, rows] of Object.entries(documents)) {
      for (const row of rows) {
        const status = await ensureDocument(transaction, collectionName, row, fields[collectionName]);
        summary[status] += 1;
      }
    }
    return {
      summary,
      users: { B: anchorId, C: IDS.C, D: IDS.D, E: IDS.E },
      identifiers: { C: { userId: IDS.C, inviteCode: "TESTREPLC" }, E: { userId: IDS.E, inviteCode: "TESTREPLE" } },
      tree: "REAL_B -> TEST_REPL_C -> TEST_REPL_D; TEST_REPL_E independent",
      seedNamespace: REPLACEMENT_TEST_NAMESPACE
    };
  });
  return result.result || result;
}

module.exports = { IDS, normalizeAnchorUserId, prepareReplacementTestScenario, scenarioDocuments };
