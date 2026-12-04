const assert = require("assert");
const Module = require("module");
const { recordRewardsIfEligible } = require("../../cloudfunctions/shared/reward-service");
const { settleRewardLedger, adjustWallet } = require("../../cloudfunctions/shared/wallet-service");
const { createWithdrawRequest } = require("../../cloudfunctions/shared/withdraw-service");
const { OFFICIAL_PACKAGES } = require("../../cloudfunctions/shared/product-model");
const { recordPerformanceIfNeeded, evaluateIdentityUpgrade } = require("../../cloudfunctions/shared/performance");
const { approveReplacementInTransaction } = require("../../cloudfunctions/shared/replacement-service");
const { beginProcessing, processOrderRewards } = require("../../cloudfunctions/shared/order-reward-processing");

async function main() {
  for (const [code, price] of [["PRINCIPAL", 995000], ["PARTNER", 1990000]]) {
    const product = OFFICIAL_PACKAGES.find((item) => item.packageCode === code);
    assert.strictEqual(product.priceFen, price);
    assert.strictEqual(product.rewardConfig.rewardBaseFen, price);
    assert.strictEqual(product.rewardConfig.cityEligible, false);
    assert.strictEqual(product.rewardConfig.provinceEligible, false);
    assert.strictEqual(product.rewardConfig.cityUmbrellaRewardFen, 0);
    assert.strictEqual(product.rewardConfig.provinceUmbrellaRewardFen, 0);
  }
  let writes = 0, transactions = 0;
  const db = {
    runTransaction: async (fn) => { transactions += 1; return fn({ collection: () => ({
      where: () => ({ limit: () => ({ get: async () => ({ data: [{ _id: "test-ledger", status: "PENDING", isTestData: true }] }) }) }),
      add: () => { writes += 1; }, doc: () => ({ update: () => { writes += 1; } })
    }) }); }
  };
  await assert.rejects(recordRewardsIfEligible({ db, order: { status: "RECEIVED" } }), { code: "LEGACY_REWARD_DISABLED" });
  await assert.rejects(beginProcessing(db, "historical"), { code: "LEGACY_REWARD_DISABLED" });
  await assert.rejects(processOrderRewards({ db, orderId: "historical" }), { code: "LEGACY_REWARD_DISABLED" });
  assert.strictEqual(transactions, 0);
  await assert.rejects(settleRewardLedger({ db, ledgerId: "test-ledger" }), { code: "REWARD_SOURCE_UNVERIFIED" });
  await assert.rejects(adjustWallet({ db }), { code: "REWARD_SOURCE_UNVERIFIED" });
  await assert.rejects(createWithdrawRequest({ db }), { code: "WITHDRAW_SOURCE_UNVERIFIED" });
  await assert.rejects(recordPerformanceIfNeeded({ db, order: { status: "RECEIVED" } }), { code: "V3_PERFORMANCE_NOT_READY" });
  await assert.rejects(evaluateIdentityUpgrade({ db, userId: "test-user" }), { code: "V3_PERFORMANCE_NOT_READY" });
  await assert.rejects(approveReplacementInTransaction({ db, transaction: {}, record: { status: "PENDING" } }), { code: "REPLACEMENT_POLICY_UNDECIDED" });
  assert.strictEqual(writes, 0);
  const policy = await import("../../admin-web/src/config/environment-policy.js");
  assert.strictEqual(policy.resolveAdminEnvironment({ appEnv: "test", configuredEnvId: "zhenyan-test-d2grtc0azb3718b06" }).valid, true);
  for (const config of [{ appEnv: "production" }, { appEnv: "test", configuredEnvId: "other" }, {}]) {
    assert.strictEqual(policy.resolveAdminEnvironment(config).valid, false);
  }
  const order = require("../../miniprogram/config/order");
  assert.ok(!JSON.stringify(order).includes('"requestRefund"'));
  const historicalOrder = { _id: "historical", openid: "owner", status: "REFUNDED", refundReview: { status: "COMPLETED" } };
  let databaseCalls = 0;
  const mockCloud = {
    DYNAMIC_CURRENT_ENV: "test", init() {}, getWXContext: () => ({ OPENID: "owner" }),
    database: () => ({ collection: () => {
      databaseCalls += 1;
      return { where: () => ({ limit: () => ({ get: async () => ({ data: [historicalOrder] }) }) }) };
    } })
  };
  const originalRequire = Module.prototype.require;
  let orderApi;
  let replacementApi;
  try {
    Module.prototype.require = function (name) {
      return name === "wx-server-sdk" ? mockCloud : originalRequire.apply(this, arguments);
    };
    orderApi = require("../../cloudfunctions/orderApi/index");
    replacementApi = require("../../cloudfunctions/replacementApi/index");
  } finally { Module.prototype.require = originalRequire; }
  const previousEnv = process.env.TCB_ENV;
  const previousNamespace = process.env.SCF_NAMESPACE;
  try {
    process.env.TCB_ENV = "zhenyan-test-d2grtc0azb3718b06";
    delete process.env.SCF_NAMESPACE;
    const rejected = await orderApi.main({ action: "requestRefund", orderId: "historical" });
    assert.strictEqual(rejected.code, "REFUND_APPLICATION_DISABLED");
    assert.strictEqual(databaseCalls, 0);
    const receipt = await orderApi.main({ action: "confirmReceipt", orderId: "historical" });
    assert.strictEqual(receipt.code, "HISTORICAL_ORDER_READ_ONLY");
    assert.strictEqual(databaseCalls, 1); // Ownership and economic domain are read before refusing mutation.
    const replacement = await replacementApi.main({ action: "submitReplacementRequest" });
    assert.strictEqual(replacement.code, "REPLACEMENT_POLICY_UNDECIDED");
    assert.strictEqual(databaseCalls, 1);
    const detail = await orderApi.main({ action: "getOrderDetail", orderId: "historical" });
    assert.strictEqual(detail.success, true);
    assert.deepStrictEqual(detail.data.order, historicalOrder);
  } finally {
    if (previousEnv === undefined) delete process.env.TCB_ENV; else process.env.TCB_ENV = previousEnv;
    if (previousNamespace === undefined) delete process.env.SCF_NAMESPACE; else process.env.SCF_NAMESPACE = previousNamespace;
  }
  console.log("V3 P0 safety checks passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
