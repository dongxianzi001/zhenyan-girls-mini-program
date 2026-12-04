const { isTestRuntime } = require("./_shared/test-runtime");
const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");
const { DEFAULT_AGENT_QUALIFICATION_RULES } = require("./_shared/agent-level");
const { normalizeWithdrawRules } = require("./_shared/withdraw-rules");
const { isExplicitShanghaiTimestamp } = require("./_shared/reward-rule-version");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const SETTINGS = "systemSettings";
const DEFAULT_LOW_STOCK_THRESHOLD = 5;

function success(data) { return { success: true, data }; }
function failure(code, message) { return { success: false, code, message }; }
function createBusinessError(code, message) { const error = new Error(message); error.isBusinessError = true; error.code = code; return error; }
function getParams(event) { return event.data && typeof event.data === "object" ? Object.assign({}, event, event.data) : event; }

async function assertAdmin(context) {
  const result = await adminIdentity.isAdmin(db, context);
  if (!result.isAdmin) throw createBusinessError("ADMIN_FORBIDDEN", "无管理员权限");
  return result.identity;
}

function normalizeThreshold(value) {
  const threshold = Number(value);
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 100000) throw createBusinessError("INVALID_REQUEST", "库存预警阈值必须是0到100000之间的整数");
  return threshold;
}

async function getSettingMap() {
  const result = await db.collection(SETTINGS).where({ key: db.command.in(["lowStockThreshold", "allowDevPaymentSimulation", "thirdPartyPayment", "adminUids", "adminOpenids", "agentQualificationRules", "withdrawRules", "rewardRules"]) }).limit(10).get();
  return result.data.reduce((map, item) => { map[item.key] = item.value; return map; }, {});
}

function normalizeSettings(map) {
  const threshold = Number(map.lowStockThreshold);
  let withdrawRules;
  try { withdrawRules = normalizeWithdrawRules(map.withdrawRules); }
  catch (error) { throw createBusinessError("INVALID_WITHDRAW_RULES", "提现规则配置无效"); }
  return {
    lowStockThreshold: Number.isInteger(threshold) && threshold >= 0 ? threshold : DEFAULT_LOW_STOCK_THRESHOLD,
    allowDevPaymentSimulation: map.allowDevPaymentSimulation === true,
    thirdPartyPayment: normalizeThirdPartyPayment(map.thirdPartyPayment),
    agentQualificationRules: map.agentQualificationRules && typeof map.agentQualificationRules === "object" ? map.agentQualificationRules : DEFAULT_AGENT_QUALIFICATION_RULES,
    withdrawRules,
    rewardRules: normalizeRewardRulesForSettings(map.rewardRules),
    pcAdminCount: Array.isArray(map.adminUids) ? map.adminUids.length : 0,
    miniProgramAdminCount: Array.isArray(map.adminOpenids) ? map.adminOpenids.length : 0,
    environment: process.env.TCB_ENV || "当前云环境"
  };
}

function normalizeThirdPartyPayment(value) {
  const source = value && typeof value === "object" ? value : {};
  return {
    qrCodeImage: String(source.qrCodeImage || "").trim(),
    instructions: String(source.instructions || "").trim().slice(0, 200)
  };
}

function normalizeRewardRulesForSettings(value) {
  const source = value && typeof value === "object" ? value : {};
  const v21EffectiveAt = source.v21EffectiveAt === undefined || source.v21EffectiveAt === null
    ? ""
    : String(source.v21EffectiveAt).trim();
  if (v21EffectiveAt && !isExplicitShanghaiTimestamp(v21EffectiveAt)) {
    throw createBusinessError("INVALID_REWARD_RULES", "V2.1奖励规则生效时间必须使用带 +08:00 时区的 ISO 格式");
  }
  return { v21EffectiveAt };
}

function logSettingAction(identity) {
  console.log("[admin-settings-action]", JSON.stringify({ action: "updateOperationalSettings", operatorType: identity.uid ? "uid" : "openid", timestamp: new Date().toISOString() }));
}

async function getSettings(context) {
  await assertAdmin(context);
  return normalizeSettings(await getSettingMap());
}

async function upsertSetting(key, value, database = db) {
  const result = await database.collection(SETTINGS).where({ key }).limit(1).get();
  if (result.data[0]) {
    await database.collection(SETTINGS).doc(result.data[0]._id).update({ data: { value, updatedAt: db.serverDate() } });
    return;
  }
  await database.collection(SETTINGS).add({ data: { key, value, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
}

async function updateOperationalSettings(params, context) {
  const identity = await assertAdmin(context);
  const settings = params.settings;
  if (!settings || typeof settings !== "object") throw createBusinessError("INVALID_REQUEST", "设置参数无效");
  if (!Object.prototype.hasOwnProperty.call(settings, "lowStockThreshold")) throw createBusinessError("INVALID_REQUEST", "设置字段不完整");
  const lowStockThreshold = normalizeThreshold(settings.lowStockThreshold);
  const thirdPartyPayment = normalizeThirdPartyPayment(settings.thirdPartyPayment);
  const rewardRules = normalizeRewardRulesForSettings(settings.rewardRules);
  let withdrawRules;
  if (Object.prototype.hasOwnProperty.call(settings, "withdrawRules")) {
    try { withdrawRules = normalizeWithdrawRules(settings.withdrawRules); }
    catch (error) { throw createBusinessError("INVALID_WITHDRAW_RULES", "提现规则配置无效"); }
  }
  await Promise.all([
    upsertSetting("lowStockThreshold", lowStockThreshold),
    upsertSetting("thirdPartyPayment", thirdPartyPayment),
    withdrawRules ? upsertSetting("withdrawRules", withdrawRules) : Promise.resolve(),
    upsertSetting("rewardRules", rewardRules)
  ]);
  logSettingAction(identity);
  return normalizeSettings(await getSettingMap());
}

// V3 settings updates must not rewrite the historical reward and withdrawal rules.
async function updateV3OperationalSettings(params, context) {
  const identity = await assertAdmin(context);
  const settings = params.settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw createBusinessError("INVALID_REQUEST", "设置参数无效");
  const keys = Object.keys(settings);
  if (!keys.length || keys.some((key) => !["lowStockThreshold", "thirdPartyPayment"].includes(key))) {
    throw createBusinessError("INVALID_REQUEST", "设置字段无效");
  }
  const updates = [];
  if (Object.prototype.hasOwnProperty.call(settings, "lowStockThreshold")) updates.push(["lowStockThreshold", normalizeThreshold(settings.lowStockThreshold)]);
  if (Object.prototype.hasOwnProperty.call(settings, "thirdPartyPayment")) updates.push(["thirdPartyPayment", normalizeThirdPartyPayment(settings.thirdPartyPayment)]);
  const expected = params.expected;
  if (!expected || typeof expected !== "object" || Array.isArray(expected) || keys.some((key) => !Object.prototype.hasOwnProperty.call(expected, key))) {
    throw createBusinessError("INVALID_REQUEST", "缺少原始设置值，请刷新后重试");
  }
  await db.runTransaction(async (transaction) => {
    if (expected !== undefined) {
      for (const [key] of updates) {
        const rows = (await transaction.collection(SETTINGS).where({ key }).limit(2).get()).data;
        if (rows.length > 1) throw createBusinessError("SETTINGS_DUPLICATE", "设置记录异常，请联系管理员");
        const current = rows[0] && rows[0].value;
        if (key === "lowStockThreshold") {
          const number = Number(current);
          const value = Number.isInteger(number) && number >= 0 ? number : DEFAULT_LOW_STOCK_THRESHOLD;
          if (value !== normalizeThreshold(expected[key])) throw createBusinessError("SETTINGS_CHANGED", "设置已被修改，请刷新后重试");
        } else {
          const value = normalizeThirdPartyPayment(current), original = normalizeThirdPartyPayment(expected[key]);
          if (value.qrCodeImage !== original.qrCodeImage || value.instructions !== original.instructions) throw createBusinessError("SETTINGS_CHANGED", "设置已被修改，请刷新后重试");
        }
      }
    }
    for (const [key, value] of updates) await upsertSetting(key, value, transaction);
  });
  logSettingAction(identity);
  return normalizeSettings(await getSettingMap());
}

exports.main = async (event = {}, context = {}) => {
  if (!isTestRuntime(process.env, context)) return { success: false, code: "TEST_ENVIRONMENT_REQUIRED", message: "仅允许指定测试环境" };
  try {
    const params = getParams(event);
    let data;
    switch (params.action) {
      case "getSettings": data = await getSettings(context); break;
      case "updateOperationalSettings": data = await updateOperationalSettings(params, context); break;
      case "updateV3OperationalSettings": data = await updateV3OperationalSettings(params, context); break;
      default: return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    console.error("adminSettingsApi failed", error && error.message);
    return failure("INTERNAL_ERROR", "系统设置服务暂不可用，请稍后重试");
  }
};
