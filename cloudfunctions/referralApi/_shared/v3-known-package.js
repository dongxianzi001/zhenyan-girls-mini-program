// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const PRICES = Object.freeze({ PRINCIPAL: 995000, PARTNER: 1990000, MASK: 45000 });

// Verify a single known SKU and its quantity; discounts and mixed SKUs need
// their own confirmed source representation before economic processing.
function isKnownPackageOrder(order, event) {
  const unit = PRICES[event.packageCode];
  if (!unit || order.packageCode !== event.packageCode || !Number.isSafeInteger(event.amountFen)) return false;
  if (!Array.isArray(order.items) || order.items.length !== 1) return false;
  const item = order.items[0];
  return !!item && item.productType === "PACKAGE" && item.priceFen === unit
    && Number.isSafeInteger(item.quantity) && item.quantity > 0
    && Number.isSafeInteger(item.subtotalFen) && item.subtotalFen === unit * item.quantity
    && item.subtotalFen === event.amountFen;
}

// Only server-created, explicitly versioned package snapshots can use a
// configured price and eligibility; existing fixed packages keep their rules.
function isConfiguredPackageOrder(order, event) {
  if (!order || !event || order.packagePolicyVersion !== "V3_CONFIGURED_PACKAGE_1"
    || typeof event.packageCode !== "string" || !/^[A-Z0-9_-]+$/.test(event.packageCode)
    || Object.hasOwn(PRICES, event.packageCode) || order.packageCode !== event.packageCode
    || !Array.isArray(order.items) || order.items.length !== 1) return false;
  const item = order.items[0];
  if (!item || item.productType !== "PACKAGE" || typeof item.productId !== "string" || !item.productId.trim()
    || !Number.isSafeInteger(item.priceFen) || item.priceFen <= 0 || !Number.isSafeInteger(item.quantity) || item.quantity <= 0
    || !Number.isSafeInteger(item.subtotalFen) || item.subtotalFen !== item.priceFen * item.quantity
    || event.amountFen !== item.subtotalFen) return false;
  for (const [name, keys] of [["rewardConfigSnapshot", ["directEligible"]], ["performanceConfigSnapshot", ["agentUpgradeEligible", "teamPerformanceEligible", "directRecruitEligible"]]]) {
    const a = order[name], b = event[name], c = item[name];
    if (!a || !b || !c || keys.some((key) => typeof a[key] !== "boolean" || a[key] !== b[key] || a[key] !== c[key])) return false;
  }
  return true;
}
module.exports = { isKnownPackageOrder, isConfiguredPackageOrder };
