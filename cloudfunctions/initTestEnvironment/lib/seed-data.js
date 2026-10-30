const crypto = require("crypto");
const { SEED_NAMESPACE, SEED_VERSION } = require("./constants");

const PERIOD_KEY = "2026-Q3";
const TEST_BANK_CARD = "6222000000000000";
const TEST_PAYMENT_QR = "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='600' height='600'%3E%3Crect width='600' height='600' fill='%23fff5f3'/%3E%3Crect x='30' y='30' width='540' height='540' rx='30' fill='none' stroke='%23985f69' stroke-width='12'/%3E%3Ctext x='300' y='270' text-anchor='middle' font-size='64' fill='%2371444d'%3ETEST ONLY%3C/text%3E%3Ctext x='300' y='360' text-anchor='middle' font-size='48' fill='%2371444d'%3EDO NOT PAY%3C/text%3E%3C/svg%3E";

function at(value) { return new Date(value); }
function marker() { return { seedNamespace: SEED_NAMESPACE, seedVersion: SEED_VERSION, isTestData: true }; }
function seeded(data) { return Object.assign({}, data, marker()); }
function testClaimId(transactionNo) {
  return `PAYMENT_TX:${crypto.createHash("sha256").update(transactionNo).digest("hex")}`;
}

const users = [
  ["TEST_USER_PROVINCE", "TEST_OPENID_PROVINCE", "测试省代A", "TESTPROV01", "PROVINCE", "ACTIVE", ""],
  ["TEST_USER_CITY", "TEST_OPENID_CITY", "测试市代B", "TESTCITY01", "CITY", "ACTIVE", "TEST_USER_PROVINCE"],
  ["TEST_USER_DISTRICT", "TEST_OPENID_DISTRICT", "测试区代C", "TESTDIST01", "DISTRICT", "ACTIVE", "TEST_USER_CITY"],
  ["TEST_USER_MEMBER", "TEST_OPENID_MEMBER", "测试会员D", "TESTMEMB01", "MEMBER", "ACTIVE", "TEST_USER_DISTRICT"],
  ["TEST_USER_ORIGINAL", "TEST_OPENID_ORIGINAL", "测试已退出成员E", "TESTORIG01", "CITY", "INACTIVE", "TEST_USER_CITY"],
  ["TEST_USER_REPLACEMENT", "TEST_OPENID_REPLACEMENT", "测试顶替成员F", "TESTREPL01", "MEMBER", "ACTIVE", "TEST_USER_CITY"],
  ["TEST_USER_UNBOUND", "TEST_OPENID_UNBOUND", "测试无推荐人G", "TESTNONE01", "MEMBER", "ACTIVE", ""],
  ["TEST_USER_CANDIDATE", "TEST_OPENID_CANDIDATE", "测试候选成员H", "TESTCAND01", "MEMBER", "ACTIVE", ""]
].map(([id, openid, nickname, inviteCode, identityLevel, participantStatus, referrerUserId]) => seeded({
  _id: id,
  openid,
  nickname,
  inviteCode,
  avatarUrl: "",
  phone: "",
  status: "active",
  participantStatus,
  referrerUserId,
  referralBoundAt: referrerUserId ? at("2026-07-01T02:00:00.000Z") : null,
  createdAt: at("2026-07-01T01:00:00.000Z"),
  updatedAt: at("2026-08-20T01:00:00.000Z")
}));

function packageReward(priceFen, cityFen, provinceFen) {
  return {
    directEligible: true,
    rewardBaseFen: priceFen,
    cityEligible: true,
    cityRegionRewardFen: cityFen,
    cityUmbrellaRewardFen: cityFen,
    provinceEligible: true,
    provinceRegionRewardFen: provinceFen,
    provinceUmbrellaRewardFen: provinceFen
  };
}
const noCashReward = {
  directEligible: false,
  rewardBaseFen: 0,
  cityEligible: false,
  cityRegionRewardFen: 0,
  cityUmbrellaRewardFen: 0,
  provinceEligible: false,
  provinceRegionRewardFen: 0,
  provinceUmbrellaRewardFen: 0
};
const performanceEligible = { teamPerformanceEligible: true, agentUpgradeEligible: true };

const products = [
  seeded({ _id: "TEST_PRODUCT_PACKAGE_9999", name: "【测试】主理人方案", subtitle: "【测试】5类组合 · 共75盒", productType: "PACKAGE", saleMode: "plan", packageCode: "TEST_PRINCIPAL", priceFen: 999900, originalPriceFen: 0, stock: 99, packageItems: [{ name: "【测试】产品组合", quantity: 75 }], totalBoxes: 75, rewardConfig: packageReward(999900, 2000, 5000), performanceConfig: performanceEligible, coverImage: "", images: [], enabled: true, recommended: true, sort: 200, createdAt: at("2026-07-01T01:00:00.000Z"), updatedAt: at("2026-08-20T01:00:00.000Z") }),
  seeded({ _id: "TEST_PRODUCT_PACKAGE_19999", name: "【测试】合伙人方案", subtitle: "【测试】5类组合 · 共175盒", productType: "PACKAGE", saleMode: "plan", packageCode: "TEST_PARTNER", priceFen: 1999900, originalPriceFen: 0, stock: 99, packageItems: [{ name: "【测试】产品组合", quantity: 175 }], totalBoxes: 175, rewardConfig: packageReward(1999900, 3000, 6000), performanceConfig: performanceEligible, coverImage: "", images: [], enabled: true, recommended: true, sort: 190, createdAt: at("2026-07-01T01:00:00.000Z"), updatedAt: at("2026-08-20T01:00:00.000Z") }),
  seeded({ _id: "TEST_PRODUCT_SPECIAL_MASK", name: "【测试】童颜肌底面膜", subtitle: "【测试】10盒组合装", productType: "SINGLE", saleMode: "package", categoryId: "TEST_CATEGORY_SKINCARE", priceFen: 45000, packageUnit: "组", packageQuantity: 10, packagePriceFen: 45000, minPackageBuy: 1, maxPackageBuy: 100, stock: 100, rewardConfig: noCashReward, performanceConfig: performanceEligible, coverImage: "", images: [], enabled: true, recommended: true, sort: 100, createdAt: at("2026-07-01T01:00:00.000Z"), updatedAt: at("2026-08-20T01:00:00.000Z") }),
  seeded({ _id: "TEST_PRODUCT_SINGLE", name: "【测试】普通护肤单品", subtitle: "【测试】单品", productType: "SINGLE", saleMode: "normal", categoryId: "TEST_CATEGORY_SKINCARE", priceFen: 19900, stock: 200, rewardConfig: noCashReward, performanceConfig: performanceEligible, coverImage: "", images: [], enabled: true, recommended: false, sort: 90, createdAt: at("2026-07-01T01:00:00.000Z"), updatedAt: at("2026-08-20T01:00:00.000Z") })
];

function orderItem(productId, name, priceFen, productType, saleMode) {
  return { productId, name, subtitle: "【测试】订单商品", coverImage: "", priceFen, quantity: 1, subtotalFen: priceFen, productType, saleMode, saleUnit: saleMode === "package" ? "组" : "件", rewardConfigSnapshot: productType === "PACKAGE" ? packageReward(priceFen, priceFen === 999900 ? 2000 : 3000, priceFen === 999900 ? 5000 : 6000) : noCashReward, performanceConfigSnapshot: performanceEligible };
}
function testOrder(id, orderNo, openid, status, item, createdAt, extras) {
  return seeded(Object.assign({
    _id: id,
    orderNo,
    openid,
    status,
    items: [item],
    totalQuantity: 1,
    goodsAmountFen: item.priceFen,
    freightFen: 0,
    payAmountFen: item.priceFen,
    clientRequestId: `TEST_REQUEST_${id}`,
    addressSnapshot: { receiverName: "测试收货人", phone: "00000000000", province: "测试省", city: "测试市", district: "测试区", detailAddress: "测试地址，请勿发货" },
    remark: "测试环境虚构订单，请勿发货",
    businessType: item.productType === "PACKAGE" ? "PACKAGE_ORDER" : "PRODUCT_ORDER",
    productType: item.productType,
    rewardConfigSnapshot: item.rewardConfigSnapshot,
    performanceConfigSnapshot: item.performanceConfigSnapshot,
    rewardRuleVersion: status === "RECEIVED" ? "V21_TEAM_UMBRELLA" : null,
    createdAt: at(createdAt),
    updatedAt: at(createdAt),
    paidAt: ["PAID", "SHIPPED", "RECEIVED"].includes(status) ? at(createdAt) : null,
    receivedAt: status === "RECEIVED" ? at(createdAt) : null,
    thirdPartyTransactionNoNormalized: "",
    paymentDeclaration: null,
    paymentReview: null
  }, extras || {}));
}

const receivedPackageItem = orderItem("TEST_PRODUCT_PACKAGE_9999", "【测试】主理人方案", 999900, "PACKAGE", "plan");
const receivedSingleItem = orderItem("TEST_PRODUCT_SPECIAL_MASK", "【测试】童颜肌底面膜", 45000, "SINGLE", "package");
const paidTransactionNo = "TEST_TX_PAID_0001";
const reviewTransactionNo = "TEST_TX_REVIEW_0001";
const orders = [
  testOrder("TEST_ORDER_RECEIVED_PACKAGE", "TEST_ORDER_0001", "TEST_OPENID_MEMBER", "RECEIVED", receivedPackageItem, "2026-08-10T04:00:00.000Z"),
  testOrder("TEST_ORDER_RECEIVED_SPECIAL", "TEST_ORDER_0002", "TEST_OPENID_MEMBER", "RECEIVED", receivedSingleItem, "2026-08-12T04:00:00.000Z"),
  testOrder("TEST_ORDER_PAID_PACKAGE", "TEST_ORDER_0003", "TEST_OPENID_DISTRICT", "PAID", orderItem("TEST_PRODUCT_PACKAGE_19999", "【测试】合伙人方案", 1999900, "PACKAGE", "plan"), "2026-08-15T04:00:00.000Z", { thirdPartyTransactionNoNormalized: paidTransactionNo, paymentDeclaration: { payerName: "测试付款人", thirdPartyTransactionNo: paidTransactionNo }, paymentReview: { status: "CONFIRMED" } }),
  testOrder("TEST_ORDER_PAYMENT_REVIEW", "TEST_ORDER_0004", "TEST_OPENID_REPLACEMENT", "PAYMENT_REVIEW", receivedPackageItem, "2026-08-18T04:00:00.000Z", { thirdPartyTransactionNoNormalized: reviewTransactionNo, paymentDeclaration: { payerName: "测试付款人", thirdPartyTransactionNo: reviewTransactionNo }, paymentReview: { status: "PENDING" } })
];

const relationRows = [
  ["TEST_REL_CITY", "TEST_USER_CITY", "TEST_USER_PROVINCE", "ORDER_PAID"],
  ["TEST_REL_DISTRICT", "TEST_USER_DISTRICT", "TEST_USER_CITY", "ORDER_PAID"],
  ["TEST_REL_MEMBER", "TEST_USER_MEMBER", "TEST_USER_DISTRICT", "ORDER_PAID"],
  ["TEST_REL_ORIGINAL", "TEST_USER_ORIGINAL", "TEST_USER_CITY", "ORDER_PAID"],
  ["TEST_REL_REPLACEMENT", "TEST_USER_REPLACEMENT", "TEST_USER_CITY", "REPLACEMENT_ACTIVATION"]
].map(([id, userId, referrerUserId, bindSource]) => seeded({ _id: id, userId, referrerUserId, bindSource, replacementRecordId: bindSource === "REPLACEMENT_ACTIVATION" ? "TEST_REPLACEMENT_APPROVED" : "", boundAt: at("2026-07-01T02:00:00.000Z"), createdAt: at("2026-07-01T02:00:00.000Z") }));

const profileLevels = { TEST_USER_PROVINCE: "PROVINCE", TEST_USER_CITY: "CITY", TEST_USER_DISTRICT: "DISTRICT", TEST_USER_MEMBER: "MEMBER", TEST_USER_ORIGINAL: "CITY", TEST_USER_REPLACEMENT: "MEMBER", TEST_USER_UNBOUND: "MEMBER", TEST_USER_CANDIDATE: "MEMBER" };
const profiles = Object.entries(profileLevels).map(([userId, identityLevel], index) => seeded({ _id: `TEST_PROFILE_${index + 1}`, userId, identityLevel, identityLevelSince: at("2026-07-01T02:00:00.000Z"), settlementLevel: identityLevel === "PROVINCE" ? "CITY" : identityLevel, currentPeriodKey: PERIOD_KEY, cumulativePersonalPerformanceFen: index * 45000, cumulativeDownlinePerformanceFen: Math.max(0, 60000000 - index * 5000000), cumulativeDirectValidOrderCount: index === 1 ? 4 : 0, cumulativeUpgradePersonalPerformanceFen: index * 45000, cumulativeUpgradeDownlinePerformanceFen: Math.max(0, 60000000 - index * 5000000), cumulativeUpgradeDirectValidOrderCount: index === 1 ? 4 : 0, directCityAgentCount: userId === "TEST_USER_PROVINCE" ? 1 : 0, createdAt: at("2026-07-01T02:00:00.000Z"), updatedAt: at("2026-08-20T02:00:00.000Z") }));

const quarterly = Object.entries(profileLevels).map(([userId, identityLevel], index) => seeded({ _id: `TEST_QUARTER_${index + 1}`, userId, periodKey: PERIOD_KEY, personalPerformanceFen: index * 45000, downlinePerformanceFen: Math.max(0, 58652000 - index * 5000000), teamPerformanceFen: Math.max(0, 58652000 - index * 4955000), directValidOrderCount: index === 1 ? 4 : 0, identityLevelSnapshot: identityLevel, settlementLevel: identityLevel === "PROVINCE" ? "CITY" : identityLevel, updatedAt: at("2026-08-20T02:00:00.000Z") }));

const settings = [
  seeded({ _id: "TEST_SETTING_ADMIN_OPENIDS", key: "adminOpenids", value: [], preserveExisting: true, createdAt: at("2026-07-01T00:00:00.000Z"), updatedAt: at("2026-07-01T00:00:00.000Z") }),
  seeded({ _id: "TEST_SETTING_ADMIN_UIDS", key: "adminUids", value: [], preserveExisting: true, createdAt: at("2026-07-01T00:00:00.000Z"), updatedAt: at("2026-07-01T00:00:00.000Z") }),
  seeded({ _id: "TEST_SETTING_LOW_STOCK", key: "lowStockThreshold", value: 5, createdAt: at("2026-07-01T00:00:00.000Z"), updatedAt: at("2026-07-01T00:00:00.000Z") }),
  seeded({ _id: "TEST_SETTING_DEV_PAYMENT", key: "allowDevPaymentSimulation", value: false, createdAt: at("2026-07-01T00:00:00.000Z"), updatedAt: at("2026-07-01T00:00:00.000Z") }),
  seeded({ _id: "TEST_SETTING_PAYMENT", key: "thirdPartyPayment", value: { qrCodeImage: TEST_PAYMENT_QR, instructions: "测试环境，请勿真实付款。仅使用 TEST_TX_ 前缀交易号验证人工核款流程。" }, createdAt: at("2026-07-01T00:00:00.000Z"), updatedAt: at("2026-07-01T00:00:00.000Z") }),
  seeded({ _id: "TEST_SETTING_REWARD_RULES", key: "rewardRules", value: { v21EffectiveAt: "2026-01-01T00:00:00+08:00" }, createdAt: at("2026-07-01T00:00:00.000Z"), updatedAt: at("2026-07-01T00:00:00.000Z") }),
  seeded({ _id: "TEST_SETTING_WITHDRAW_RULES", key: "withdrawRules", value: { enabled: true, minimumAmountFen: 100, maximumAmountFen: 10000000 }, createdAt: at("2026-07-01T00:00:00.000Z"), updatedAt: at("2026-07-01T00:00:00.000Z") }),
  seeded({ _id: "TEST_SETTING_AGENT_RULES", key: "agentQualificationRules", value: { memberToDistrict: { directValidOrderCount: 9, cumulativeTeamPerformanceFen: 10000000, logic: "OR" }, districtToCity: { cumulativeTeamPerformanceFen: 100000000 }, cityToProvince: { directCityAgentCount: 3 }, quarterlySettlement: { districtTeamPerformanceFen: 10000000, cityTeamPerformanceFen: 30000000, provinceTeamPerformanceFen: 100000000 } }, createdAt: at("2026-07-01T00:00:00.000Z"), updatedAt: at("2026-07-01T00:00:00.000Z") })
];

const seedByCollection = {
  users,
  addresses: [seeded({ _id: "TEST_ADDRESS_MEMBER", openid: "TEST_OPENID_MEMBER", receiverName: "测试收货人", phone: "00000000000", province: "测试省", city: "测试市", district: "测试区", detailAddress: "测试地址，请勿发货", isDefault: true, createdAt: at("2026-07-01T01:00:00.000Z"), updatedAt: at("2026-07-01T01:00:00.000Z") })],
  categories: [seeded({ _id: "TEST_CATEGORY_SKINCARE", name: "【测试】护肤", code: "TEST_SKINCARE", icon: "", image: "", enabled: true, sort: 100, createdAt: at("2026-07-01T01:00:00.000Z"), updatedAt: at("2026-07-01T01:00:00.000Z") })],
  products,
  orders,
  systemSettings: settings,
  homeConfigs: [seeded({ _id: "TEST_HOME_CONFIG", enabled: true, hero: { image: "", bannerType: "template", title: "【测试】臻颜少女", subtitle: "测试环境品牌首页", buttonText: "查看测试方案" }, brand: { slogan: "【测试】品牌运营环境", description: "所有内容均为虚构测试数据" }, quickEntries: [], featuredPackages: [{ productId: "TEST_PRODUCT_PACKAGE_9999", sort: 1 }, { productId: "TEST_PRODUCT_PACKAGE_19999", sort: 2 }], brandServices: [{ title: "测试服务", icon: "" }], createdAt: at("2026-07-01T01:00:00.000Z"), updatedAt: at("2026-07-01T01:00:00.000Z") })],
  referralCandidates: [seeded({ _id: "TEST_CANDIDATE_RECORD", userId: "TEST_USER_CANDIDATE", referrerUserId: "TEST_USER_CITY", inviteCode: "TESTCITY01", receivedAt: at("2026-08-20T01:00:00.000Z"), expiresAt: at("2030-01-01T00:00:00.000Z"), createdAt: at("2026-08-20T01:00:00.000Z"), updatedAt: at("2026-08-20T01:00:00.000Z") })],
  referralRelations: relationRows,
  performanceRecords: [
    seeded({ _id: "TEST_PERFORMANCE_PACKAGE", orderId: "TEST_ORDER_RECEIVED_PACKAGE", orderNo: "TEST_ORDER_0001", buyerUserId: "TEST_USER_MEMBER", goodsAmountFen: 999900, payAmountFen: 999900, performanceFen: 999900, completedAt: at("2026-08-10T04:00:00.000Z"), directReferrerUserId: "TEST_USER_DISTRICT", ancestorUserIds: ["TEST_USER_DISTRICT", "TEST_USER_CITY", "TEST_USER_PROVINCE"], periodKey: PERIOD_KEY, performanceType: "ORDER_COMPLETED", performanceConfigSnapshot: performanceEligible, createdAt: at("2026-08-10T04:00:00.000Z") }),
    seeded({ _id: "TEST_PERFORMANCE_SPECIAL", orderId: "TEST_ORDER_RECEIVED_SPECIAL", orderNo: "TEST_ORDER_0002", buyerUserId: "TEST_USER_MEMBER", goodsAmountFen: 45000, payAmountFen: 45000, performanceFen: 45000, completedAt: at("2026-08-12T04:00:00.000Z"), directReferrerUserId: "TEST_USER_DISTRICT", ancestorUserIds: ["TEST_USER_DISTRICT", "TEST_USER_CITY", "TEST_USER_PROVINCE"], periodKey: PERIOD_KEY, performanceType: "ORDER_COMPLETED", performanceConfigSnapshot: performanceEligible, createdAt: at("2026-08-12T04:00:00.000Z") })
  ],
  agentProfiles: profiles,
  agentLevelRecords: [seeded({ _id: "TEST_LEVEL_CITY", userId: "TEST_USER_CITY", fromLevel: "DISTRICT", toLevel: "CITY", effectiveAt: at("2026-07-01T02:00:00.000Z"), reasonType: "TEAM_PERFORMANCE", reasonSnapshot: { downlinePerformanceFen: 100000000 }, createdAt: at("2026-07-01T02:00:00.000Z") })],
  quarterlyPerformance: quarterly,
  directRewardSequences: [seeded({ _id: "TEST_USER_DISTRICT", userId: "TEST_USER_DISTRICT", directEligibleOrderCount: 1, createdAt: at("2026-08-10T04:00:00.000Z"), updatedAt: at("2026-08-10T04:00:00.000Z") })],
  rewardLedgers: [
    seeded({ _id: "TEST_LEDGER_DIRECT", idempotencyKey: "TEST:ORDER:0001:DIRECT", userId: "TEST_USER_DISTRICT", sourceOrderId: "TEST_ORDER_RECEIVED_PACKAGE", sourceOrderNo: "TEST_ORDER_0001", rewardType: "DIRECT_REWARD", amountFen: 199980, status: "SETTLED", description: "【测试】直属推荐奖励 第1单 20%", ruleSnapshot: { directOrderIndex: 1, rateBps: 2000, rewardRuleVersion: "V21_TEAM_UMBRELLA" }, createdAt: at("2026-08-10T04:00:00.000Z"), settledAt: at("2026-08-11T04:00:00.000Z") }),
    seeded({ _id: "TEST_LEDGER_CITY", idempotencyKey: "TEST:ORDER:0001:CITY", userId: "TEST_USER_CITY", sourceOrderId: "TEST_ORDER_RECEIVED_PACKAGE", sourceOrderNo: "TEST_ORDER_0001", rewardType: "CITY_UMBRELLA_REWARD", amountFen: 2000, status: "PENDING", description: "【测试】市代伞下奖", ruleSnapshot: { fixedRewardFen: 2000, rewardRuleVersion: "V21_TEAM_UMBRELLA" }, createdAt: at("2026-08-10T04:00:00.000Z") }),
    seeded({ _id: "TEST_LEDGER_PROVINCE", idempotencyKey: "TEST:ORDER:0001:PROVINCE", userId: "TEST_USER_PROVINCE", sourceOrderId: "TEST_ORDER_RECEIVED_PACKAGE", sourceOrderNo: "TEST_ORDER_0001", rewardType: "PROVINCE_UMBRELLA_REWARD", amountFen: 5000, status: "PENDING", description: "【测试】省代伞下奖", ruleSnapshot: { fixedRewardFen: 5000, rewardRuleVersion: "V21_TEAM_UMBRELLA" }, createdAt: at("2026-08-10T04:00:00.000Z") })
  ],
  quarterSettlements: [seeded({ _id: "TEST_QUARTER_SETTLEMENT_CITY", idempotencyKey: "TEST:QUARTER:2026-Q3:CITY", periodKey: PERIOD_KEY, userId: "TEST_USER_CITY", identityLevel: "CITY", settlementLevel: "CITY", teamPerformanceFen: 58652000, excludedDownlinePerformanceFen: 0, finalPerformanceFen: 58652000, rateBps: 500, amountFen: 2932600, status: "PREVIEW", ruleSnapshot: { testOnly: true }, createdAt: at("2026-08-20T04:00:00.000Z") })],
  wallets: [seeded({ _id: "TEST_WALLET_DISTRICT", userId: "TEST_USER_DISTRICT", availableBalanceFen: 199980, frozenBalanceFen: 10000, createdAt: at("2026-08-11T04:00:00.000Z"), updatedAt: at("2026-08-20T04:00:00.000Z") })],
  walletRecords: [seeded({ _id: "TEST_WALLET_RECORD_DIRECT", idempotencyKey: "TEST:SETTLE:DIRECT", userId: "TEST_USER_DISTRICT", walletId: "TEST_WALLET_DISTRICT", recordType: "REWARD_SETTLE", direction: "IN", amountFen: 199980, beforeAvailableFen: 0, afterAvailableFen: 199980, sourceType: "REWARD_LEDGER", sourceId: "TEST_LEDGER_DIRECT", description: "【测试】直属奖励结算", createdAt: at("2026-08-11T04:00:00.000Z") })],
  withdrawRequests: [seeded({ _id: "TEST_WITHDRAW_PENDING", idempotencyKey: "TEST:WITHDRAW:0001", userId: "TEST_USER_DISTRICT", amountFen: 10000, status: "PENDING", accountInfoSnapshot: { payeeName: "测试用户A", bankName: "测试银行", bankCardNo: TEST_BANK_CARD, phone: "00000000000", bankBranch: "测试支行", bankCardLast4: "0000" }, walletRecordIds: [], auditRemark: "", createdAt: at("2026-08-20T04:00:00.000Z"), updatedAt: at("2026-08-20T04:00:00.000Z") })],
  adminAuditLogs: [seeded({ _id: "TEST_AUDIT_SEED", action: "TEST_SEED_CREATED", targetId: SEED_NAMESPACE, orderId: "", operatorUserId: "TEST_INITIALIZER", beforeStatus: "", afterStatus: "", createdAt: at("2026-08-20T04:00:00.000Z") })],
  replacementRecords: [seeded({ _id: "TEST_REPLACEMENT_APPROVED", idempotencyKey: "TEST:REPLACEMENT:0001", applicantUserId: "TEST_USER_CITY", originalUserId: "TEST_USER_ORIGINAL", replacementUserId: "TEST_USER_REPLACEMENT", referrerUserId: "TEST_USER_CITY", reason: "不再参与", remark: "【测试】人员顶替历史", status: "APPROVED", beforeSnapshot: { originalParticipantStatus: "ACTIVE" }, afterSnapshot: { originalParticipantStatus: "INACTIVE", replacementParticipantStatus: "ACTIVE" }, createdAt: at("2026-07-10T04:00:00.000Z"), reviewedAt: at("2026-07-11T04:00:00.000Z"), reviewedBy: "TEST_ADMIN" })],
  paymentTransactionClaims: [
    seeded({ _id: testClaimId(paidTransactionNo), normalizedTransactionNo: paidTransactionNo, status: "ACTIVE", orderId: "TEST_ORDER_PAID_PACKAGE", orderNo: "TEST_ORDER_0003", claimedAt: at("2026-08-15T04:00:00.000Z"), releasedAt: null, history: [{ action: "CLAIMED", orderId: "TEST_ORDER_PAID_PACKAGE", at: at("2026-08-15T04:00:00.000Z") }], createdAt: at("2026-08-15T04:00:00.000Z"), updatedAt: at("2026-08-15T04:00:00.000Z") }),
    seeded({ _id: testClaimId(reviewTransactionNo), normalizedTransactionNo: reviewTransactionNo, status: "ACTIVE", orderId: "TEST_ORDER_PAYMENT_REVIEW", orderNo: "TEST_ORDER_0004", claimedAt: at("2026-08-18T04:00:00.000Z"), releasedAt: null, history: [{ action: "CLAIMED", orderId: "TEST_ORDER_PAYMENT_REVIEW", at: at("2026-08-18T04:00:00.000Z") }], createdAt: at("2026-08-18T04:00:00.000Z"), updatedAt: at("2026-08-18T04:00:00.000Z") })
  ]
};

function getSeedDocuments() {
  return Object.keys(seedByCollection).reduce((result, collectionName) => {
    result[collectionName] = seedByCollection[collectionName].map((item) => Object.assign({}, item));
    return result;
  }, {});
}

module.exports = {
  PERIOD_KEY,
  TEST_BANK_CARD,
  TEST_PAYMENT_QR,
  getSeedDocuments
};
