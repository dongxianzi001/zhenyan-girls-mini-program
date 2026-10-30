const {
  COLLECTIONS,
  RESET_CONFIRMATION,
  SEED_CONFIRMATION,
  SEED_NAMESPACE,
  assertTestEnvironment,
  environmentError
} = require("./constants");
const { TEST_BANK_CARD, getSeedDocuments } = require("./seed-data");

function errorText(error) {
  return `${error && error.code || ""} ${error && error.message || ""}`;
}

function isMissingCollection(error) {
  return /DATABASE_COLLECTION_NOT_EXIST|collection.*not.*exist|collection.*不存在/i.test(errorText(error));
}

function isExistingCollection(error) {
  return /DATABASE_COLLECTION_EXIST|already.*exist|collection.*已存在/i.test(errorText(error));
}

async function ensureCollection(db, collectionName) {
  try {
    await db.collection(collectionName).limit(1).get();
    return "alreadyExists";
  } catch (error) {
    if (!isMissingCollection(error)) throw error;
  }
  if (typeof db.createCollection !== "function") {
    throw environmentError("CREATE_COLLECTION_UNSUPPORTED", `当前 SDK 无法创建集合 ${collectionName}`);
  }
  try {
    await db.createCollection(collectionName);
    return "created";
  } catch (error) {
    if (isExistingCollection(error)) return "alreadyExists";
    throw error;
  }
}

async function collectionExists(db, collectionName) {
  try {
    await db.collection(collectionName).limit(1).get();
    return true;
  } catch (error) {
    if (isMissingCollection(error)) return false;
    throw error;
  }
}

async function findDocument(collection, id) {
  try {
    const result = await collection.doc(id).get();
    if (Array.isArray(result && result.data)) return result.data[0] || null;
    return result && result.data || null;
  } catch (error) {
    if (/not.*exist|not.*found|DOCUMENT_NOT_FOUND|-502002/i.test(errorText(error))) return null;
    throw error;
  }
}

async function upsertSeedDocument(db, collectionName, source) {
  const document = Object.assign({}, source);
  const id = String(document._id || "").trim();
  const preserveExisting = document.preserveExisting === true;
  delete document.preserveExisting;
  if (!id || !id.startsWith("TEST_") && collectionName !== "paymentTransactionClaims") {
    throw environmentError("INVALID_TEST_SEED_ID", `测试数据 ${collectionName} 缺少安全的固定 ID`);
  }
  if (document.seedNamespace !== SEED_NAMESPACE) {
    throw environmentError("INVALID_TEST_SEED_MARKER", `测试数据 ${collectionName}/${id} 缺少 seed 标记`);
  }
  if (collectionName === "users" && !String(document.openid || "").startsWith("TEST_OPENID_")) {
    throw environmentError("INVALID_TEST_OPENID", `测试用户 ${id} 使用了非测试 OpenID`);
  }
  if (collectionName === "products" && !String(document.name || "").startsWith("【测试】")) {
    throw environmentError("INVALID_TEST_PRODUCT", `测试商品 ${id} 缺少测试标识`);
  }
  if (collectionName === "orders" && !String(document.orderNo || "").startsWith("TEST_ORDER_")) {
    throw environmentError("INVALID_TEST_ORDER", `测试订单 ${id} 缺少测试标识`);
  }
  if (collectionName === "paymentTransactionClaims" && !String(document.normalizedTransactionNo || "").startsWith("TEST_TX_")) {
    throw environmentError("INVALID_TEST_TRANSACTION", `测试交易号 ${id} 缺少 TEST_TX_ 前缀`);
  }
  if (collectionName === "withdrawRequests" && document.accountInfoSnapshot && document.accountInfoSnapshot.bankCardNo !== TEST_BANK_CARD) {
    throw environmentError("INVALID_TEST_BANK_CARD", `测试结算申请 ${id} 使用了非白名单测试卡号`);
  }
  const collection = db.collection(collectionName);
  const existing = await findDocument(collection, id);
  if (existing && (preserveExisting || existing.seedVersion === document.seedVersion)) {
    return "alreadyExists";
  }
  if (existing) {
    const updates = Object.assign({}, document);
    delete updates._id;
    await collection.doc(id).update({ data: updates });
    return "updated";
  }
  await collection.add({ data: document });
  return "created";
}

function emptySummary() {
  return { created: 0, alreadyExists: 0, updated: 0, skipped: 0 };
}

function record(summary, result) {
  if (!Object.prototype.hasOwnProperty.call(summary, result)) summary.skipped += 1;
  else summary[result] += 1;
}

async function prepareStructure({ db, envId }) {
  assertTestEnvironment(envId);
  const createdCollections = [];
  const existingCollections = [];
  const failedCollections = [];
  for (const collectionName of COLLECTIONS) {
    try {
      const result = await ensureCollection(db, collectionName);
      if (result === "created") createdCollections.push(collectionName);
      else existingCollections.push(collectionName);
    } catch (error) {
      failedCollections.push({
        collection: collectionName,
        code: String(error && error.code || "CREATE_COLLECTION_FAILED"),
        message: String(error && error.message || error).slice(0, 200)
      });
    }
  }
  return { environment: envId, createdCollections, existingCollections, failedCollections };
}

async function seedTestData({ db, envId, confirmation }) {
  assertTestEnvironment(envId);
  if (confirmation !== SEED_CONFIRMATION) {
    throw environmentError("SEED_CONFIRMATION_REQUIRED", `Confirmation phrase required: ${SEED_CONFIRMATION}`);
  }
  const missingCollections = [];
  for (const collectionName of COLLECTIONS) {
    if (!await collectionExists(db, collectionName)) missingCollections.push(collectionName);
  }
  if (missingCollections.length) {
    throw environmentError("TEST_STRUCTURE_NOT_READY", `Missing test collections: ${missingCollections.join(", ")}`);
  }

  // 当前 SDK 无法可靠读取索引元数据，执行前必须人工确认清单中的唯一索引。
  const seedSummary = emptySummary();
  const byCollection = {};
  const seeds = getSeedDocuments();
  for (const [collectionName, documents] of Object.entries(seeds)) {
    byCollection[collectionName] = emptySummary();
    for (const document of documents) {
      const result = await upsertSeedDocument(db, collectionName, document);
      record(seedSummary, result);
      record(byCollection[collectionName], result);
    }
  }
  return {
    environment: envId,
    warning: "请确认 TEST_ENV_INDEX_CHECKLIST 中所有 REQUIRED UNIQUE INDEX 已创建后再执行Seed。",
    seedNamespace: SEED_NAMESPACE,
    seed: seedSummary,
    byCollection
  };
}

async function getTestEnvironmentStatus({ db, envId }) {
  assertTestEnvironment(envId);
  const existingCollections = [];
  const missingCollections = [];
  const seedCountByCollection = {};
  let seedCount = 0;
  for (const collectionName of COLLECTIONS) {
    if (!await collectionExists(db, collectionName)) {
      missingCollections.push(collectionName);
      seedCountByCollection[collectionName] = 0;
      continue;
    }
    existingCollections.push(collectionName);
    const result = await db.collection(collectionName).where({ seedNamespace: SEED_NAMESPACE }).count();
    const count = Number(result && result.total || 0);
    seedCountByCollection[collectionName] = count;
    seedCount += count;
  }
  return {
    environment: envId,
    expectedCollectionCount: COLLECTIONS.length,
    existingCollections,
    missingCollections,
    seedNamespace: SEED_NAMESPACE,
    seedExists: seedCount > 0,
    seedCount,
    seedCountByCollection
  };
}

async function resetTestData({ db, envId, confirmation }) {
  assertTestEnvironment(envId);
  if (confirmation !== RESET_CONFIRMATION) {
    throw environmentError("RESET_CONFIRMATION_REQUIRED", `必须提供确认短语 ${RESET_CONFIRMATION}`);
  }
  const summary = emptySummary();
  const byCollection = {};
  for (const collectionName of COLLECTIONS) {
    byCollection[collectionName] = emptySummary();
    while (true) {
      let rows;
      try {
        rows = await db.collection(collectionName).where({ seedNamespace: SEED_NAMESPACE }).limit(100).get();
      } catch (error) {
        if (isMissingCollection(error)) {
          byCollection[collectionName].skipped += 1;
          summary.skipped += 1;
          break;
        }
        throw error;
      }
      const list = rows.data || [];
      if (!list.length) break;
      for (const item of list) {
        await db.collection(collectionName).doc(item._id).remove();
        summary.updated += 1;
        byCollection[collectionName].updated += 1;
      }
      if (list.length < 100) break;
    }
  }
  return { environment: envId, removed: summary.updated, summary, byCollection };
}

module.exports = {
  collectionExists,
  ensureCollection,
  getTestEnvironmentStatus,
  isMissingCollection,
  prepareStructure,
  resetTestData,
  seedTestData,
  upsertSeedDocument
};
