const { fenToYuan } = require("./money");

const FORMAL_MINIMUM_WITHDRAW_FEN = 10000;

function isReleaseExperience(environment) {
  return environment?.valid === true && environment.buildTarget === "production-release"
    && environment.envVersion === "develop" && environment.environmentName === "test";
}

function asFen(value) {
  const amount = Number(value);
  return Number.isInteger(amount) && amount >= 0 ? amount : 0;
}

function settlementRuleView(availableFen, rules) {
  const value = rules && typeof rules === "object" ? rules : {};
  const availableAmountFen = asFen(availableFen);
  const minimumAmountFen = Math.max(FORMAL_MINIMUM_WITHDRAW_FEN, asFen(value.minimumAmountFen));
  const configuredMaximumFen = asFen(value.maximumAmountFen);
  const effectiveMaximumFen = configuredMaximumFen > 0
    ? Math.min(availableAmountFen, configuredMaximumFen)
    : availableAmountFen;
  const shortfallFen = Math.max(0, minimumAmountFen - availableAmountFen);
  const enabled = value.enabled === true;
  const canApply = enabled && availableAmountFen >= minimumAmountFen && effectiveMaximumFen >= minimumAmountFen;
  let eligibilityMessage = "";
  if (!enabled) eligibilityMessage = "提现申请暂未开放";
  else if (availableAmountFen === 0) eligibilityMessage = "当前暂无可提现余额";
  else if (availableAmountFen < minimumAmountFen) eligibilityMessage = `距离最低提现金额 ¥${fenToYuan(minimumAmountFen)} 还差 ¥${fenToYuan(shortfallFen)}`;
  else if (effectiveMaximumFen < minimumAmountFen) eligibilityMessage = "当前单笔上限低于最低提现金额，请联系平台处理";

  return {
    enabled,
    canApply,
    zeroBalance: availableAmountFen === 0,
    belowMinimum: availableAmountFen > 0 && availableAmountFen < minimumAmountFen,
    availableAmountFen,
    availableYuan: fenToYuan(availableAmountFen),
    minimumAmountFen,
    minimumYuan: fenToYuan(minimumAmountFen),
    configuredMaximumFen,
    effectiveMaximumFen,
    effectiveMaximumYuan: fenToYuan(effectiveMaximumFen),
    shortfallFen,
    shortfallYuan: fenToYuan(shortfallFen),
    maximumRuleText: configuredMaximumFen > 0
      ? `不超过可提现余额，且单笔不超过 ¥${fenToYuan(configuredMaximumFen)}`
      : "不超过可提现余额",
    eligibilityMessage
  };
}

function withdrawEntryText(availableFen, rules) {
  const view = settlementRuleView(availableFen, rules);
  return view.canApply ? "申请提现" : view.eligibilityMessage;
}

function validateWithdrawAmount(amountFen, availableFen, rules) {
  const value = rules && typeof rules === "object" ? rules : {};
  if (value.enabled !== true) return "提现申请暂未开放";
  if (!Number.isInteger(amountFen) || amountFen <= 0) return "请输入正确的申请金额";
  const minimumAmountFen = Math.max(FORMAL_MINIMUM_WITHDRAW_FEN, asFen(value.minimumAmountFen));
  const maximumAmountFen = asFen(value.maximumAmountFen);
  if (amountFen < minimumAmountFen) return `本次申请不能低于 ¥${fenToYuan(minimumAmountFen)}`;
  if (maximumAmountFen > 0 && amountFen > maximumAmountFen) return `本次申请不能超过 ¥${fenToYuan(maximumAmountFen)}`;
  if (amountFen > asFen(availableFen)) return "申请金额不能超过可提现余额";
  return "";
}

function createWithdrawClientRequestId(now, random) {
  const timestamp = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const entropySource = Number.isFinite(Number(random)) ? Number(random) : Math.random();
  const entropy = Math.floor(Math.max(0, Math.min(entropySource, 0.999999999)) * 0xffffff).toString(36).padStart(5, "0");
  return `wd_${timestamp.toString(36)}_${entropy}`;
}

function settlementNumber(value) {
  const parts = String(value || "").split(":").filter(Boolean);
  return (parts[parts.length - 1] || "-").toUpperCase();
}

function walletAmounts(data) {
  const format = (value) => Number.isSafeInteger(value) && value >= 0 ? `¥${fenToYuan(value)}` : "—";
  return { availableText: format(data.wallet?.availableBalanceFen), pendingText: format(data.pendingRewardFen),
    inProgressText: format(data.wallet?.frozenBalanceFen) };
}

function withdrawalNumber(id, experience) {
  return experience ? `尾号 ${settlementNumber(id).slice(-8)}` : settlementNumber(id);
}

module.exports = {
  FORMAL_MINIMUM_WITHDRAW_FEN,
  isReleaseExperience,
  walletAmounts,
  withdrawalNumber,
  settlementRuleView,
  withdrawEntryText,
  validateWithdrawAmount,
  createWithdrawClientRequestId,
  settlementNumber
};
