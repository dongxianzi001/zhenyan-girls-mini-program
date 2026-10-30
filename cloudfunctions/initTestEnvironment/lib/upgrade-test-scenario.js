const { evaluateIdentityUpgrade, getPeriodKey, recordPerformanceIfNeeded } = require("../_shared/performance");
const {
  PREPARE_UPGRADE_CONFIRMATION,
  UPGRADE_TEST_NAMESPACE,
  assertTestEnvironment,
  environmentError
} = require("./constants");

const PURPOSE = "IDENTITY_UPGRADE";
const RECEIVED_AT = new Date("2026-09-04T02:00:00.000Z");
const MAX_ORDERS_PER_INVOCATION = 2;
const SCENARIOS = Object.freeze({
  DIRECT_9_V1: { userId: "TEST_UPGRADE_DIRECT", initialLevel: "MEMBER", status: "ACTIVE", trigger: "QUALIFIED_DIRECT_MEMBER_COUNT" },
  SAME_DIRECT_9_ORDERS_V1: { userId: "TEST_UPGRADE_SAME_DIRECT_9_ORDERS", initialLevel: "MEMBER", status: "ACTIVE", trigger: "SAME_DIRECT_ORDER_COUNTEREXAMPLE" },
  TEAM_100K_V1: { userId: "TEST_UPGRADE_TEAM", initialLevel: "MEMBER", status: "ACTIVE", trigger: "TEAM_PERFORMANCE_100K" },
  DISTRICT_TO_CITY_V1: { userId: "TEST_UPGRADE_CITY", initialLevel: "DISTRICT", status: "ACTIVE", trigger: "TEAM_PERFORMANCE_1M" },
  CITY_TO_PROVINCE_V1: { userId: "TEST_UPGRADE_PROVINCE", initialLevel: "CITY", status: "ACTIVE", trigger: "DIRECT_CITY_COUNT" },
  NO_SKIP_V1: { userId: "TEST_UPGRADE_NOSKIP", initialLevel: "MEMBER", status: "ACTIVE", trigger: "NO_LEVEL_SKIP" },
  INACTIVE_NO_UPGRADE_V1: { userId: "TEST_UPGRADE_INACTIVE", initialLevel: "MEMBER", status: "INACTIVE", trigger: "INACTIVE_BLOCK" }
});
const INVITE_CODES = Object.freeze({
  TEST_UPGRADE_DIRECT: "UPGRADEDIREC",
  TEST_UPGRADE_DIRECT_D1: "UPGDIRD01",
  TEST_UPGRADE_DIRECT_D2: "UPGDIRD02",
  TEST_UPGRADE_DIRECT_D3: "UPGDIRD03",
  TEST_UPGRADE_DIRECT_D4: "UPGDIRD04",
  TEST_UPGRADE_DIRECT_D5: "UPGDIRD05",
  TEST_UPGRADE_DIRECT_D6: "UPGDIRD06",
  TEST_UPGRADE_DIRECT_D7: "UPGDIRD07",
  TEST_UPGRADE_DIRECT_D8: "UPGDIRD08",
  TEST_UPGRADE_DIRECT_D9: "UPGDIRD09",
  TEST_UPGRADE_SAME_DIRECT_9_ORDERS: "UPGRADESAMED",
  TEST_UPGRADE_SAME_DIRECT_9_ORDERS_D1: "UPGSAMED01",
  TEST_UPGRADE_TEAM: "UPGRADETEAM",
  TEST_UPGRADE_TEAM_D1: "UPGTEAMD01",
  TEST_UPGRADE_CITY: "UPGRADECITY",
  TEST_UPGRADE_CITY_D1: "UPGCITYD01",
  TEST_UPGRADE_PROVINCE: "UPGRADEPROVI",
  TEST_UPGRADE_CITY_CHILD_1: "UPGCITYC01",
  TEST_UPGRADE_CITY_CHILD_2: "UPGCITYC02",
  TEST_UPGRADE_CITY_CHILD_3: "UPGCITYC03",
  TEST_UPGRADE_CITY_CHILD_DISTRICT: "UPGCITYDST",
  TEST_UPGRADE_CITY_CHILD_INACTIVE: "UPGCITYINA",
  TEST_UPGRADE_CITY_NON_DIRECT: "UPGCITYNON",
  TEST_UPGRADE_NOSKIP: "UPGRADENOSKI",
  TEST_UPGRADE_INACTIVE: "UPGRADEINACT"
});

async function findOne(collection, query) {
  const result = await collection.where(query).limit(1).get();
  return result.data[0] || null;
}

async function findAll(collection, query) {
  const result = await collection.where(query).limit(100).get();
  return result.data;
}

function marked(value) {
  return Object.assign({}, value, { isTestData: true, seedNamespace: UPGRADE_TEST_NAMESPACE, testPurpose: PURPOSE });
}

function inviteCodeFor(id) {
  const code = INVITE_CODES[id];
  if (!code) throw environmentError("UPGRADE_TEST_INVITE_CODE_MISSING", `No invite code is defined for fixture ${id}`);
  return code;
}

function fixtureUserIds(scenario) {
  if (scenario.scenarioKey === "DIRECT_9_V1") return [scenario.userId].concat(Array.from({ length: 9 }, (_, index) => `${scenario.userId}_D${index + 1}`));
  if (["SAME_DIRECT_9_ORDERS_V1", "TEAM_100K_V1", "DISTRICT_TO_CITY_V1"].includes(scenario.scenarioKey)) return [scenario.userId, `${scenario.userId}_D1`];
  if (scenario.scenarioKey === "CITY_TO_PROVINCE_V1") return [
    scenario.userId,
    "TEST_UPGRADE_CITY_CHILD_1",
    "TEST_UPGRADE_CITY_CHILD_2",
    "TEST_UPGRADE_CITY_CHILD_3",
    "TEST_UPGRADE_CITY_CHILD_DISTRICT",
    "TEST_UPGRADE_CITY_CHILD_INACTIVE",
    "TEST_UPGRADE_CITY_NON_DIRECT"
  ];
  return [scenario.userId];
}

async function assertInviteCodesAvailable(db, scenario) {
  for (const fixtureId of fixtureUserIds(scenario)) {
    const inviteCode = inviteCodeFor(fixtureId);
    const owner = await findOne(db.collection("users"), { inviteCode });
    if (owner && owner._id !== fixtureId) {
      throw environmentError("UPGRADE_TEST_INVITE_CODE_CONFLICT", `测试用户邀请码冲突：${fixtureId} / ${inviteCode}`);
    }
  }
}

function testUser(db, id, level, status = "ACTIVE", referrerUserId = "") {
  return marked({
    _id: id,
    openid: `TEST_NON_WECHAT_${id}`,
    authIdentityKind: "TEST_NON_WECHAT",
    nickname: `【TEST】${id}`,
    inviteCode: inviteCodeFor(id),
    avatarUrl: "",
    phone: "",
    status: "active",
    participantStatus: status,
    identityLevel: level,
    settlementLevel: "MEMBER",
    referrerUserId,
    referralBoundAt: referrerUserId ? db.serverDate() : null,
    createdAt: db.serverDate(),
    updatedAt: db.serverDate()
  });
}

function testProfile(db, id, level, values = {}) {
  return marked(Object.assign({
    _id: `TEST_UPGRADE_PROFILE_${id}`,
    userId: id,
    identityLevel: level,
    identityLevelSince: null,
    settlementLevel: "MEMBER",
    currentPeriodKey: getPeriodKey(RECEIVED_AT),
    cumulativePersonalPerformanceFen: 0,
    cumulativeDownlinePerformanceFen: 0,
    cumulativeDirectValidOrderCount: 0,
    cumulativeUpgradePersonalPerformanceFen: 0,
    cumulativeUpgradeDownlinePerformanceFen: 0,
    cumulativeUpgradeDirectValidOrderCount: 0,
    cumulativeUpgradeQualifiedDirectMemberCount: 0,
    directCityAgentCount: 0,
    createdAt: db.serverDate(),
    updatedAt: db.serverDate()
  }, values));
}

function upgradeClientRequestId(key) {
  const value = `UPGRADE_${key}`;
  if (value.length > 100) throw environmentError("UPGRADE_TEST_CLIENT_REQUEST_ID_INVALID", "Upgrade TEST client request id exceeds the formal order limit");
  return value;
}

function relation(db, childId, parentId) {
  return marked({
    _id: `TEST_UPGRADE_REL_${childId}`,
    userId: childId,
    referrerUserId: parentId,
    source: "TEST_SCENARIO_SETUP",
    bindSource: "TEST_SCENARIO_SETUP",
    boundAt: db.serverDate(),
    createdAt: db.serverDate()
  });
}

function assertOwned(existing, id) {
  if (!existing || existing.isTestData !== true || existing.seedNamespace !== UPGRADE_TEST_NAMESPACE) {
    throw environmentError("UPGRADE_TEST_SCENARIO_CONFLICT", `Existing document conflicts with ${id}`);
  }
}

function assertExpected(existing, expected, fields) {
  assertOwned(existing, expected._id);
  if ((fields || []).some((field) => existing[field] !== expected[field])) {
    throw environmentError("UPGRADE_TEST_SCENARIO_CONFLICT", `Existing TEST document conflicts with ${expected._id}`);
  }
}

async function ensureDocument(db, collectionName, document, fields) {
  const existing = await findOne(db.collection(collectionName), { _id: document._id });
  if (existing) { assertExpected(existing, document, fields); return existing; }
  if (collectionName === "users") {
    const inviteOwner = await findOne(db.collection("users"), { inviteCode: document.inviteCode });
    if (inviteOwner && inviteOwner._id !== document._id) {
      throw environmentError("UPGRADE_TEST_INVITE_CODE_CONFLICT", `测试用户邀请码冲突：${document._id} / ${document.inviteCode}`);
    }
  }
  try {
    await db.collection(collectionName).add({ data: document });
  } catch (error) {
    if (collectionName !== "users" || !/duplicate|E11000|inviteCode/i.test(String(error && error.message || ""))) throw error;
    const inviteOwner = await findOne(db.collection("users"), { inviteCode: document.inviteCode });
    if (inviteOwner && inviteOwner._id === document._id) return inviteOwner;
    throw environmentError("UPGRADE_TEST_INVITE_CODE_CONFLICT", `测试用户邀请码冲突：${document._id} / ${document.inviteCode}`);
  }
  return document;
}

async function ensureSubject(db, scenario) {
  await ensureDocument(db, "users", testUser(db, scenario.userId, scenario.initialLevel, scenario.status), ["openid", "inviteCode", "participantStatus", "identityLevel", "referrerUserId"]);
  const initial = scenario.scenarioKey === "NO_SKIP_V1"
    ? { cumulativeDownlinePerformanceFen: 100000000, cumulativeUpgradeDownlinePerformanceFen: 100000000 }
    : scenario.scenarioKey === "INACTIVE_NO_UPGRADE_V1"
      ? { cumulativeDownlinePerformanceFen: 10000000, cumulativeUpgradeDownlinePerformanceFen: 10000000, cumulativeDirectValidOrderCount: 9, cumulativeUpgradeDirectValidOrderCount: 9 }
      : {};
  await ensureDocument(db, "agentProfiles", testProfile(db, scenario.userId, scenario.initialLevel, initial), ["userId", "identityLevel"]);
}

async function ensureChild(db, parentId, childId, level = "MEMBER", status = "ACTIVE", attach = true) {
  await ensureDocument(db, "users", testUser(db, childId, level, status, attach ? parentId : ""), ["openid", "inviteCode", "participantStatus", "identityLevel", "referrerUserId"]);
  await ensureDocument(db, "agentProfiles", testProfile(db, childId, level), ["userId", "identityLevel"]);
  if (attach) await ensureDocument(db, "referralRelations", relation(db, childId, parentId), ["userId", "referrerUserId", "bindSource"]);
}

function testOrder(db, subject, childId, key, amountFen, productType = "PACKAGE") {
  return marked({
    _id: `TEST_UPGRADE_ORDER_${key}`,
    orderNo: `TEST_UPGRADE_${key}`,
    clientRequestId: upgradeClientRequestId(key),
    openid: `TEST_NON_WECHAT_${childId}`,
    buyerUserId: childId,
    status: "RECEIVED",
    receivedAt: RECEIVED_AT,
    firstReceivedAt: RECEIVED_AT,
    productType,
    payAmountFen: amountFen,
    goodsAmountFen: amountFen,
    performanceConfigSnapshot: { teamPerformanceEligible: true, agentUpgradeEligible: true },
    rewardConfigSnapshot: { directEligible: false, rewardBaseFen: 0, cityEligible: false, provinceEligible: false },
    testScenarioKey: subject.scenarioKey,
    createdAt: db.serverDate(),
    updatedAt: db.serverDate()
  });
}

function assertUpgradeTestOrder(existing, expected) {
  const matchesFixture = existing
    && existing._id === expected._id
    && existing.orderNo === expected.orderNo
    && existing.openid === expected.openid
    && existing.buyerUserId === expected.buyerUserId
    && existing.seedNamespace === UPGRADE_TEST_NAMESPACE
    && existing.testPurpose === PURPOSE
    && existing.testScenarioKey === expected.testScenarioKey;
  const requestIdCompatible = existing && (!String(existing.clientRequestId || "").trim()
    || existing.clientRequestId === expected.clientRequestId);
  if (!matchesFixture || !requestIdCompatible || existing.isTestData !== true) {
    throw environmentError("UPGRADE_TEST_ORDER_CONFLICT", `Existing document conflicts with ${expected._id}`);
  }
}

async function ensureUpgradeTestOrder(db, expected) {
  const existing = await findOne(db.collection("orders"), { _id: expected._id });
  if (existing) {
    assertUpgradeTestOrder(existing, expected);
    return { order: existing, created: false };
  }
  const requestOwner = await findOne(db.collection("orders"), { openid: expected.openid, clientRequestId: expected.clientRequestId });
  if (requestOwner && requestOwner._id !== expected._id) {
    throw environmentError("UPGRADE_TEST_ORDER_REQUEST_CONFLICT", `Upgrade TEST order request id conflicts with ${expected._id}`);
  }
  try {
    await db.collection("orders").add({ data: expected });
    return { order: expected, created: true };
  } catch (error) {
    if (!/duplicate|E11000|clientRequestId/i.test(String(error && error.message || ""))) throw error;
    const concurrent = await findOne(db.collection("orders"), { _id: expected._id });
    if (concurrent) {
      assertUpgradeTestOrder(concurrent, expected);
      return { order: concurrent, created: false };
    }
    throw environmentError("UPGRADE_TEST_ORDER_REQUEST_CONFLICT", `Upgrade TEST order request id conflicts with ${expected._id}`);
  }
}

async function processOrder(db, scenario, childId, suffix, amountFen, productType) {
  const order = testOrder(db, scenario, childId, `${scenario.scenarioKey}_${suffix}`, amountFen, productType);
  const ensured = await ensureUpgradeTestOrder(db, order);
  return recordPerformanceIfNeeded({ db, order: ensured.order });
}

async function profileSnapshot(db, userId) {
  const [user, profile] = await Promise.all([
    findOne(db.collection("users"), { _id: userId }),
    findOne(db.collection("agentProfiles"), { userId })
  ]);
  if (!user || !profile) throw environmentError("UPGRADE_TEST_SUBJECT_MISSING", "Upgrade TEST subject is missing");
  return {
    identityLevel: profile.identityLevel,
    userIdentityLevel: user.identityLevel,
    settlementLevel: profile.settlementLevel,
    qualifiedDirectMemberCount: Number(profile.cumulativeUpgradeQualifiedDirectMemberCount || 0),
    directValidOrderCount: Number(profile.cumulativeUpgradeDirectValidOrderCount || 0),
    teamPerformanceFen: Number(profile.cumulativeUpgradeDownlinePerformanceFen || 0),
    directCityAgentCount: Number(profile.directCityAgentCount || 0)
  };
}

async function markStarted(db, scenario, before) {
  const user = await findOne(db.collection("users"), { _id: scenario.userId });
  if (user.upgradeTestBeforeSnapshot) return user.upgradeTestBeforeSnapshot;
  await db.collection("users").doc(scenario.userId).update({ data: { upgradeTestBeforeSnapshot: db.command.set(before), updatedAt: db.serverDate() } });
  return before;
}

async function finish(db, scenario, before, thresholdCheck) {
  const after = await profileSnapshot(db, scenario.userId);
  const records = await findAll(db.collection("agentLevelRecords"), { userId: scenario.userId });
  const orders = await findAll(db.collection("orders"), { testScenarioKey: scenario.scenarioKey });
  const performances = [];
  for (const order of orders) {
    const performance = await findOne(db.collection("performanceRecords"), { orderId: order._id });
    if (performance) performances.push(performance);
  }
  const namespaceMarker = { isTestData: true, seedNamespace: UPGRADE_TEST_NAMESPACE, testPurpose: PURPOSE };
  const scenarioMarker = Object.assign({}, namespaceMarker, { testScenarioKey: scenario.scenarioKey });
  for (const item of records) await db.collection("agentLevelRecords").doc(item._id).update({ data: scenarioMarker });
  for (const item of performances) await db.collection("performanceRecords").doc(item._id).update({ data: scenarioMarker });
  const fixtureUsers = await findAll(db.collection("users"), { seedNamespace: UPGRADE_TEST_NAMESPACE });
  for (const fixture of fixtureUsers) {
    const quarterly = await findOne(db.collection("quarterlyPerformance"), { userId: fixture._id, periodKey: getPeriodKey(RECEIVED_AT) });
    if (quarterly) await db.collection("quarterlyPerformance").doc(quarterly._id).update({ data: namespaceMarker });
  }
  const result = {
    scenarioKey: scenario.scenarioKey,
    userId: scenario.userId,
    trigger: scenario.trigger,
    before,
    thresholdCheck,
    after,
    upgradeRecordIds: records.map((item) => item._id),
    orderIds: orders.map((item) => item._id),
    performanceRecordCount: performances.length
  };
  await db.collection("users").doc(scenario.userId).update({ data: { upgradeTestResult: db.command.set(result), upgradeTestCompletedAt: db.serverDate(), updatedAt: db.serverDate() } });
  return result;
}

function orderStep(childId, suffix, amountFen, productType, thresholdAfter = false) {
  return { childId, suffix, amountFen, productType, thresholdAfter };
}

function scenarioOrderSteps(scenario) {
  const parent = scenario.userId;
  if (scenario.scenarioKey === "DIRECT_9_V1") {
    return Array.from({ length: 8 }, (_, index) => orderStep(`${parent}_D${index + 1}`, `D${index + 1}`, 100, "PACKAGE"))
      .concat(Array.from({ length: 3 }, (_, index) => orderStep(`${parent}_D1`, `D1_EXTRA_${index + 1}`, 100, "PACKAGE", index === 2)))
      .concat([orderStep(`${parent}_D9`, "D9", 100, "PACKAGE")]);
  }
  if (scenario.scenarioKey === "SAME_DIRECT_9_ORDERS_V1") {
    return Array.from({ length: 9 }, (_, index) => orderStep(`${parent}_D1`, `D1_${index + 1}`, 100, "PACKAGE", index === 8));
  }
  if (["TEAM_100K_V1", "DISTRICT_TO_CITY_V1"].includes(scenario.scenarioKey)) {
    const beforeAmount = scenario.scenarioKey === "DISTRICT_TO_CITY_V1" ? 99999999 : 9999999;
    return [orderStep(`${parent}_D1`, "BEFORE", beforeAmount, "SINGLE", true), orderStep(`${parent}_D1`, "AT", 1, "SPECIAL")];
  }
  return [];
}

function maxOrdersForScenario(scenario) {
  return ["TEAM_100K_V1", "DISTRICT_TO_CITY_V1"].includes(scenario.scenarioKey) ? 1 : MAX_ORDERS_PER_INVOCATION;
}

async function ensureOrderScenarioFixtures(db, scenario) {
  if (scenario.scenarioKey === "DIRECT_9_V1") {
    for (let index = 1; index <= 9; index += 1) await ensureChild(db, scenario.userId, `${scenario.userId}_D${index}`);
    return;
  }
  if (["SAME_DIRECT_9_ORDERS_V1", "TEAM_100K_V1", "DISTRICT_TO_CITY_V1"].includes(scenario.scenarioKey)) {
    await ensureChild(db, scenario.userId, `${scenario.userId}_D1`);
  }
}

async function getCompletedOrderCount(db, scenario, steps) {
  let completed = 0;
  for (const step of steps) {
    const orderId = testOrder(db, scenario, step.childId, `${scenario.scenarioKey}_${step.suffix}`, step.amountFen, step.productType)._id;
    if (await findOne(db.collection("performanceRecords"), { orderId })) completed += 1;
  }
  return completed;
}

function retryableTransactionReason(error) {
  return error && ["TRANSACTION_BUSY", "TRANSACTION_CONFLICT"].includes(error.code) ? error.code : "";
}

async function upgradeTransactionError(db, scenario, steps, error) {
  const reason = retryableTransactionReason(error);
  if (!reason) return error;
  const completedOrders = await getCompletedOrderCount(db, scenario, steps);
  const retryable = environmentError("UPGRADE_TEST_TRANSACTION_RETRYABLE", "数据库繁忙，可安全重试当前验证步骤");
  retryable.retryable = true;
  retryable.reason = reason;
  retryable.scenarioKey = scenario.scenarioKey;
  retryable.completedOrders = completedOrders;
  retryable.remainingOrders = steps.length - completedOrders;
  return retryable;
}

async function saveThresholdSnapshot(db, scenario) {
  const user = await findOne(db.collection("users"), { _id: scenario.userId });
  if (user && user.upgradeTestThresholdSnapshot) return user.upgradeTestThresholdSnapshot;
  const snapshot = await profileSnapshot(db, scenario.userId);
  await db.collection("users").doc(scenario.userId).update({ data: { upgradeTestThresholdSnapshot: db.command.set(snapshot), updatedAt: db.serverDate() } });
  return snapshot;
}

async function runOrderChunk(db, scenario, steps) {
  let processedThisInvocation = 0;
  let thresholdCheck = null;
  const chunkLimit = maxOrdersForScenario(scenario);
  for (const step of steps) {
    const order = testOrder(db, scenario, step.childId, `${scenario.scenarioKey}_${step.suffix}`, step.amountFen, step.productType);
    const existingPerformance = await findOne(db.collection("performanceRecords"), { orderId: order._id });
    if (!existingPerformance) {
      if (processedThisInvocation >= chunkLimit) break;
      await processOrder(db, scenario, step.childId, step.suffix, step.amountFen, step.productType);
      processedThisInvocation += 1;
    }
    if (step.thresholdAfter) thresholdCheck = await saveThresholdSnapshot(db, scenario);
  }
  const completedOrders = await getCompletedOrderCount(db, scenario, steps);
  return { completedOrders, processedThisInvocation, thresholdCheck };
}

async function attachThirdCity(db, parentId, childId) {
  const child = await findOne(db.collection("users"), { _id: childId });
  if (child.referrerUserId && child.referrerUserId !== parentId) throw environmentError("UPGRADE_TEST_SCENARIO_CONFLICT", "Third CITY fixture already has another parent");
  if (!child.referrerUserId) await db.collection("users").doc(childId).update({ data: { referrerUserId: parentId, referralBoundAt: db.serverDate(), updatedAt: db.serverDate() } });
  await ensureDocument(db, "referralRelations", relation(db, childId, parentId), ["userId", "referrerUserId", "bindSource"]);
}

async function runProvince(db, scenario) {
  const parent = scenario.userId;
  await ensureChild(db, parent, "TEST_UPGRADE_CITY_CHILD_1", "CITY");
  await ensureChild(db, parent, "TEST_UPGRADE_CITY_CHILD_2", "PROVINCE");
  await ensureChild(db, parent, "TEST_UPGRADE_CITY_CHILD_3", "CITY", "ACTIVE", false);
  await ensureChild(db, parent, "TEST_UPGRADE_CITY_CHILD_DISTRICT", "DISTRICT");
  await ensureChild(db, parent, "TEST_UPGRADE_CITY_CHILD_INACTIVE", "CITY", "INACTIVE");
  await ensureChild(db, "TEST_UPGRADE_CITY_CHILD_1", "TEST_UPGRADE_CITY_NON_DIRECT", "CITY");
  await evaluateIdentityUpgrade({ db, userId: parent });
  const thresholdCheck = await profileSnapshot(db, parent);
  await attachThirdCity(db, parent, "TEST_UPGRADE_CITY_CHILD_3");
  await evaluateIdentityUpgrade({ db, userId: parent });
  return thresholdCheck;
}

async function executeNonOrderScenario(db, scenario) {
  if (scenario.scenarioKey === "CITY_TO_PROVINCE_V1") return runProvince(db, scenario);
  await evaluateIdentityUpgrade({ db, userId: scenario.userId });
  return null;
}

function progressResult(scenario, before, after, totalOrders, completedOrders, thresholdCheck) {
  return {
    scenarioKey: scenario.scenarioKey,
    userId: scenario.userId,
    trigger: scenario.trigger,
    before,
    thresholdCheck,
    after,
    totalOrders,
    completedOrders,
    remainingOrders: totalOrders - completedOrders,
    scenarioCompleted: false,
    currentIdentityLevel: after.identityLevel,
    currentSettlementLevel: after.settlementLevel,
    qualifiedDirectMemberCount: after.qualifiedDirectMemberCount,
    directValidOrderCount: after.directValidOrderCount,
    teamPerformanceFen: after.teamPerformanceFen,
    upgradeRecordIds: []
  };
}

async function prepareUpgradeTestScenario({ db, envId, confirmation, scenarioKey }) {
  assertTestEnvironment(envId);
  if (confirmation !== PREPARE_UPGRADE_CONFIRMATION) {
    throw environmentError("UPGRADE_TEST_CONFIRMATION_REQUIRED", `Confirmation phrase required: ${PREPARE_UPGRADE_CONFIRMATION}`);
  }
  const key = String(scenarioKey || "").trim();
  const definition = SCENARIOS[key];
  if (!definition) throw environmentError("UPGRADE_TEST_SCENARIO_INVALID", "Unsupported identity upgrade TEST scenario");
  const scenario = Object.assign({ scenarioKey: key }, definition);
  const totalOrders = scenarioOrderSteps(scenario).length;
  const existingSubject = await findOne(db.collection("users"), { _id: scenario.userId });
  if (existingSubject && existingSubject.upgradeTestResult) {
    assertOwned(existingSubject, scenario.userId);
    return Object.assign({ alreadyProcessed: true, scenarioCompleted: true, totalOrders, completedOrders: totalOrders, remainingOrders: 0 }, existingSubject.upgradeTestResult);
  }
  await assertInviteCodesAvailable(db, scenario);
  await ensureSubject(db, scenario);
  const currentUser = await findOne(db.collection("users"), { _id: scenario.userId });
  if (currentUser.upgradeTestResult) return Object.assign({ alreadyProcessed: true, scenarioCompleted: true, totalOrders, completedOrders: totalOrders, remainingOrders: 0 }, currentUser.upgradeTestResult);
  const before = await markStarted(db, scenario, await profileSnapshot(db, scenario.userId));
  const steps = scenarioOrderSteps(scenario);
  if (steps.length) {
    await ensureOrderScenarioFixtures(db, scenario);
    let chunk;
    try {
      chunk = await runOrderChunk(db, scenario, steps);
    } catch (error) {
      throw await upgradeTransactionError(db, scenario, steps, error);
    }
    const latestUser = await findOne(db.collection("users"), { _id: scenario.userId });
    const thresholdCheck = chunk.thresholdCheck || latestUser.upgradeTestThresholdSnapshot || null;
    if (chunk.completedOrders < steps.length) {
      const after = await profileSnapshot(db, scenario.userId);
      return Object.assign({ alreadyProcessed: false }, progressResult(scenario, before, after, steps.length, chunk.completedOrders, thresholdCheck));
    }
    const result = await finish(db, scenario, before, thresholdCheck || await profileSnapshot(db, scenario.userId));
    return Object.assign({ alreadyProcessed: false, scenarioCompleted: true, totalOrders: steps.length, completedOrders: steps.length, remainingOrders: 0 }, result);
  }
  const thresholdCheck = await executeNonOrderScenario(db, scenario);
  return Object.assign({ alreadyProcessed: false, scenarioCompleted: true, totalOrders: 0, completedOrders: 0, remainingOrders: 0 }, await finish(db, scenario, before, thresholdCheck));
}

module.exports = { INVITE_CODES, MAX_ORDERS_PER_INVOCATION, SCENARIOS, ensureUpgradeTestOrder, fixtureUserIds, inviteCodeFor, prepareUpgradeTestScenario, profileSnapshot, retryableTransactionReason, scenarioOrderSteps, testOrder, upgradeClientRequestId };
