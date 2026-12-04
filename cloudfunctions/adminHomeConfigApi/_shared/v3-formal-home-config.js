// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { normalizeHomeConfig } = require("./home-config");
const { isFormalOrderRuntime, formalCloudFile, matchesFundDomain } = require("./v3-formal-order-runtime");

const COLLECTION = "v3HomeConfigs";
const CONFIG_ID = "V3_FORMAL_HOME";

function isFormalHomeRuntime(env, context) {
  return env?.V3_FORMAL_HOME_CONFIG === "enabled" && isFormalOrderRuntime(env, context);
}

function isMissingHomeCollection(error) {
  return /DATABASE_COLLECTION_NOT_EXIST|collection.*not.*exist|collection.*不存在/i.test(`${error?.code || ""} ${error?.message || ""}`);
}

async function readFormalHomeRecord(database) {
  const rows = await database.collection(COLLECTION).where({ _id: CONFIG_ID }).limit(1).get();
  const record = rows.data[0] || null;
  if (record && (record.domain !== "V3" || !matchesFundDomain(record, true)
    || !Number.isSafeInteger(record.revision) || record.revision <= 0 || !record.config || typeof record.config !== "object")) {
    throw Object.assign(new Error("首页配置来源异常"), { code: "HOME_CONFIG_DOMAIN_INVALID" });
  }
  return record;
}

async function readFormalHomeConfig(database) {
  let record;
  try { record = await readFormalHomeRecord(database); }
  catch (error) { if (!isMissingHomeCollection(error)) throw error; }
  let legacy;
  if (!record) {
    try { legacy = (await database.collection("homeConfigs").where({ enabled: true }).limit(1).get()).data[0]; }
    catch (error) { if (!isMissingHomeCollection(error)) throw error; }
    if (legacy?.isTestData === true || legacy?.fundDomain === "TEST_SIMULATION") legacy = null;
  }
  const config = normalizeHomeConfig(record?.config || legacy);
  // V2 copy can seed the editor. V2 products and foreign storage IDs cannot be published by V3.
  if (!record) config.featuredPackages = [];
  if (config.hero.image && !formalCloudFile(config.hero.image)) config.hero.image = "";
  for (const item of [...config.quickEntries, ...config.brandServices]) {
    if (item.icon && !formalCloudFile(item.icon)) item.icon = "";
  }
  return { revision: record?.revision || 0, config };
}

module.exports = { COLLECTION, CONFIG_ID, isFormalHomeRuntime, isMissingHomeCollection, readFormalHomeRecord, readFormalHomeConfig };
