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

async function upsertSetting(key, value) {
  const result = await db.collection(SETTINGS).where({ key }).limit(1).get();
  if (result.data[0]) {
    await db.collection(SETTINGS).doc(result.data[0]._id).update({ data: { value, updatedAt: db.serverDate() } });
    return;
  }
  await db.collection(SETTINGS).add({ data: { key, value, createdAt: db.serverDate(), updatedAt: db.serverDate() } });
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

exports.main = async (event = {}, context = {}) => {
  try {
    const params = getParams(event);
    let data;
    switch (params.action) {
      case "getSettings": data = await getSettings(context); break;
      case "updateOperationalSettings": data = await updateOperationalSettings(params, context); break;
      default: return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) return failure(error.code, error.message);
    console.error("adminSettingsApi failed", error && error.message);
    return failure("INTERNAL_ERROR", "系统设置服务暂不可用，请稍后重试");
  }
};
