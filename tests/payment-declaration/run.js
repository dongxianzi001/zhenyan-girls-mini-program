const assert = require("assert");
const Module = require("module");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const ORDER_API = path.join(ROOT, "cloudfunctions", "orderApi", "index.js");
const TEST_ENV_ID = "zhenyan-test-d2grtc0azb3718b06";
const FORMAL_ENV_ID = "cloud1-d0gg4j781065160fc";
const SET_MARKER = "__TEST_DB_COMMAND_SET__";
const INC_MARKER = "__TEST_DB_COMMAND_INC__";

function clone(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  }
  return value;
}

function matches(document, query) {
  return Object.entries(query || {}).every(([key, value]) => value && value.__testIn ? value.__testIn.includes(document[key]) : document[key] === value);
}

function applyUpdate(document, data) {
  Object.entries(data || {}).forEach(([field, value]) => {
    if (value && Object.prototype.hasOwnProperty.call(value, INC_MARKER)) {
      document[field] = (document[field] || 0) + value[INC_MARKER];
      return;
    }
    if (value && value[SET_MARKER] === true) {
      document[field] = clone(value.value);
      return;
    }
    if (value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date)) {
      if (document[field] === null) {
        const error = new Error(`PathNotViable: Cannot create nested field in ${field}: null`);
        error.code = "PATH_NOT_VIABLE";
        throw error;
      }
      document[field] = Object.assign({}, document[field] || {}, clone(value));
      return;
    }
    document[field] = clone(value);
  });
}

function createDatabase() {
  const db = {
    state: {},
    openid: "TEST_OPENID_BUYER",
    failOrderUpdate: false,
    failClaimCreate: false,
    busyAttempts: 0,
    injectedTransaction: null,
    beforeNextTransaction: null,
    command: {
      set(value) { return { [SET_MARKER]: true, value }; },
      inc(value) { return { [INC_MARKER]: value }; },
      in(values) { return { __testIn: values }; }
    },
    serverDate() { return new Date("2026-08-30T00:00:00.000Z"); },
    reset(state) {
      this.state = clone(state);
      this.failOrderUpdate = false;
      this.failClaimCreate = false;
      this.busyAttempts = 0;
      this.injectedTransaction = null;
      this.beforeNextTransaction = null;
    },
    collection(name) { return collectionApi(this, this.state, name); },
    async runTransaction(callback) {
      if (this.busyAttempts > 0) { this.busyAttempts--; throw new Error("ResourceUnavailable.TransactionBusy"); }
      if (this.injectedTransaction) {
        const injection = this.injectedTransaction;
        this.injectedTransaction = null;
        this.state = clone(injection.state);
        throw new Error(injection.error);
      }
      if (this.beforeNextTransaction) {
        const before = this.beforeNextTransaction;
        this.beforeNextTransaction = null;
        before(this.state);
      }
      const pending = clone(this.state);
      const transaction = { collection: (name) => collectionApi(this, pending, name) };
      const result = await callback(transaction);
      this.state = pending;
      return { result };
    }
  };
  return db;
}

function collectionApi(db, state, name) {
  if (!state[name]) state[name] = [];
  const rows = state[name];
  return {
    where(query) {
      return {
        async get() { return { data: rows.filter((row) => matches(row, query)).map(clone) }; },
        orderBy() { return this; },
        async update({ data }) {
          const selected = rows.filter((row) => matches(row, query));
          selected.forEach((row) => applyUpdate(row, data));
          return { stats: { updated: selected.length } };
        },
        limit() {
          return { async get() { return { data: rows.filter((row) => matches(row, query)).map(clone) }; } };
        }
      };
    },
    doc(id) {
      return {
        async update({ data }) {
          if (name === "orders" && db.failOrderUpdate) throw new Error("SIMULATED_ORDER_UPDATE_FAILURE");
          const document = rows.find((row) => row._id === id);
          if (!document) throw new Error("DOCUMENT_NOT_FOUND");
          applyUpdate(document, data);
          return { stats: { updated: 1 } };
        }
      };
    },
    async add({ data }) {
      if (name === "paymentTransactionClaims" && db.failClaimCreate) throw new Error("SIMULATED_CLAIM_CREATE_FAILURE");
      if (data._id && rows.some((row) => row._id === data._id)) {
        const error = new Error("DUPLICATE_KEY");
        error.code = "DUPLICATE_KEY";
        throw error;
      }
      const document = clone(data);
      if (!document._id) document._id = `mock-${name}-${rows.length}`;
      rows.push(document);
      return { _id: document._id };
    }
  };
}

function pendingOrder(overrides = {}) {
  return Object.assign({
    _id: "TEST_ORDER_PENDING",
    orderNo: "TEST_ORDER_PENDING_NO",
    openid: "TEST_OPENID_BUYER",
    economicDomain: "V3",
    status: "PENDING_PAYMENT",
    payAmountFen: 999900,
    expiresAt: new Date("2030-01-01T00:00:00.000Z"),
    thirdPartyTransactionNoNormalized: "",
    paymentDeclaration: null,
    paymentReview: null,
    refundRequest: null,
    refundReview: null,
    umbrellaRewardProcessing: null
  }, overrides);
}

function initialState(orders = [pendingOrder()], claims = []) {
  return {
    orders,
    paymentTransactionClaims: claims,
    v3ProductCodeControl: [{ _id: "V3_PRODUCT_CODE_LOCK", domain: "V3", revision: 0 }],
    systemSettings: [{ _id: "TEST_PAYMENT", key: "thirdPartyPayment", value: { qrCodeImage: "cloud://test/payment-qr.png" } }]
  };
}

function declaration(orderId, transactionNo = "TEST_TX_0001") {
  return {
    action: "submitPaymentDeclaration",
    orderId,
    payerName: "测试付款人",
    thirdPartyTransactionNo: transactionNo,
    paymentTime: "2026-08-30T08:00:00+08:00",
    proofImage: "cloud://test/payment-proof.png",
    confirmed: true
  };
}

const db = createDatabase();
let checkoutFixture = null;
let realProductApi = null;
const cloudMock = {
  DYNAMIC_CURRENT_ENV: Symbol("DYNAMIC_CURRENT_ENV"),
  init() {},
  database() { return db; },
  getWXContext() { return { OPENID: db.openid }; },
  async callFunction({ name, data }) {
    if (name === "productApi" && data && data.action === "validateCheckout" && realProductApi) return { result: await realProductApi.main(data, { namespace: process.env.TCB_ENV }) };
    if (name !== "productApi" || !data || data.action !== "validateCheckout" || !checkoutFixture) throw new Error("UNEXPECTED_CLOUD_FUNCTION_CALL");
    return { result: { success: true, data: clone(checkoutFixture) } };
  }
};

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === "wx-server-sdk" && parent && parent.filename === ORDER_API) return cloudMock;
  return originalLoad.call(this, request, parent, isMain);
};
delete require.cache[require.resolve(ORDER_API)];
const orderApi = require(ORDER_API);
Module._load = originalLoad;

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

async function submit(event) {
  return orderApi.main(event);
}

(async () => {
  const previousTcbEnv = process.env.TCB_ENV;
  const previousNamespace = process.env.SCF_NAMESPACE;
  process.env.TCB_ENV = TEST_ENV_ID;
  delete process.env.SCF_NAMESPACE;
  try {
    await test("1 null paymentDeclaration accepts a declaration", async () => {
      db.reset(initialState());
      const result = await submit(declaration("TEST_ORDER_PENDING"));
      assert.strictEqual(result.success, true);
    });

    await test("2 successful declaration enters PAYMENT_REVIEW", async () => {
      assert.strictEqual(db.state.orders[0].status, "PAYMENT_REVIEW");
    });

    await test("3 paymentDeclaration is stored as one complete object", async () => {
      const value = db.state.orders[0].paymentDeclaration;
      assert.strictEqual(value.payerName, "测试付款人");
      assert.strictEqual(value.thirdPartyTransactionNo, "TEST_TX_0001");
      assert.strictEqual(value.thirdPartyTransactionNoNormalized, "TEST_TX_0001");
      assert.strictEqual(value.amountFen, 999900);
      assert(value.paymentTime instanceof Date);
      assert(value.declaredAt instanceof Date);
    });

    await test("4 normalized transaction number is written to the order", async () => {
      assert.strictEqual(db.state.orders[0].thirdPartyTransactionNoNormalized, "TEST_TX_0001");
    });

    await test("5 deterministic payment claim is created", async () => {
      assert.strictEqual(db.state.paymentTransactionClaims.length, 1);
      assert.strictEqual(db.state.paymentTransactionClaims[0].orderId, "TEST_ORDER_PENDING");
      assert.strictEqual(db.state.paymentTransactionClaims[0].status, "ACTIVE");
    });

    await test("6 order update failure rolls back the claim", async () => {
      db.reset(initialState());
      db.failOrderUpdate = true;
      const result = await submit(declaration("TEST_ORDER_PENDING", "TEST_TX_UPDATE_FAIL"));
      assert.strictEqual(result.success, false);
      assert.strictEqual(db.state.paymentTransactionClaims.length, 0);
      assert.strictEqual(db.state.orders[0].status, "PENDING_PAYMENT");
      assert.strictEqual(db.state.orders[0].paymentDeclaration, null);
    });

    await test("7 claim creation failure leaves the order unchanged", async () => {
      db.reset(initialState());
      db.failClaimCreate = true;
      const result = await submit(declaration("TEST_ORDER_PENDING", "TEST_TX_CLAIM_FAIL"));
      assert.strictEqual(result.success, false);
      assert.strictEqual(db.state.orders[0].status, "PENDING_PAYMENT");
      assert.strictEqual(db.state.orders[0].paymentDeclaration, null);
    });

    await test("8 another order cannot reuse an active transaction number", async () => {
      db.reset(initialState([
        pendingOrder({ _id: "ORDER_A", orderNo: "ORDER_A_NO" }),
        pendingOrder({ _id: "ORDER_B", orderNo: "ORDER_B_NO" })
      ]));
      assert.strictEqual((await submit(declaration("ORDER_A", "TEST_TX_SHARED"))).success, true);
      const conflict = await submit(declaration("ORDER_B", "TEST_TX_SHARED"));
      assert.strictEqual(conflict.success, false);
      assert.strictEqual(conflict.code, "THIRD_PARTY_TRANSACTION_CONFLICT");
      assert.strictEqual(db.state.orders.find((item) => item._id === "ORDER_B").status, "PENDING_PAYMENT");
    });

    await test("9 repeated PAYMENT_REVIEW submission does not create another claim", async () => {
      db.reset(initialState());
      assert.strictEqual((await submit(declaration("TEST_ORDER_PENDING", "TEST_TX_REPEAT"))).success, true);
      const repeated = await submit(declaration("TEST_ORDER_PENDING", "TEST_TX_REPEAT"));
      assert.strictEqual(repeated.success, true);
      assert.strictEqual(repeated.data.alreadySubmitted, true);
      assert.strictEqual(db.state.paymentTransactionClaims.length, 1);
    });

    await test("10 TEST environment rejects transaction numbers without TEST_TX_", async () => {
      db.reset(initialState());
      const result = await submit(declaration("TEST_ORDER_PENDING", "REAL_TX_0001"));
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.code, "INVALID_TEST_TRANSACTION");
      assert.strictEqual(db.state.paymentTransactionClaims.length, 0);
      assert.strictEqual(db.state.orders[0].status, "PENDING_PAYMENT");
    });

    await test("10a TEST context alone still enforces the transaction prefix", async () => {
      db.reset(initialState());
      delete process.env.TCB_ENV;
      try {
        const result = await orderApi.main(declaration("TEST_ORDER_PENDING", "REAL_TX_0001"), { namespace: TEST_ENV_ID });
        assert.strictEqual(result.code, "INVALID_TEST_TRANSACTION");
        assert.strictEqual(db.state.paymentTransactionClaims.length, 0);
        assert.strictEqual(db.state.orders[0].status, "PENDING_PAYMENT");
        assert.strictEqual((await orderApi.main(declaration("TEST_ORDER_PENDING", "TEST_TX_CONTEXT"), { namespace: TEST_ENV_ID })).success, true);
      } finally { process.env.TCB_ENV = TEST_ENV_ID; }
    });

    await test("10b TEST payment does not expose or require a payment QR", async () => {
      db.reset(initialState());
      db.state.systemSettings = [];
      const info = await orderApi.main({ action: "getPaymentInfo", orderId: "TEST_ORDER_PENDING" });
      assert.strictEqual(info.success, true);
      assert.deepStrictEqual(info.data.paymentConfig, { testOnly: true });
      assert.strictEqual((await submit(declaration("TEST_ORDER_PENDING", "TEST_TX_NO_QR"))).success, true);
    });

    await test("11 Seed-compatible null payment fields remain supported", async () => {
      db.reset(initialState([pendingOrder({ _id: "TEST_ORDER_SEED_SHAPE", orderNo: "TEST_ORDER_SEED_NO" })]));
      const result = await submit(declaration("TEST_ORDER_SEED_SHAPE", "TEST_TX_SEED_SHAPE"));
      assert.strictEqual(result.success, true);
      assert.strictEqual(db.state.orders[0].paymentReview.status, "PENDING");
    });

    await test("12 payment and refund state transitions remain unchanged", async () => {
      const constants = require(path.join(ROOT, "cloudfunctions", "orderApi", "constants.js"));
      assert.strictEqual(constants.canTransition("PENDING_PAYMENT", "PAYMENT_REVIEW"), true);
      assert.strictEqual(constants.canTransition("PENDING_PAYMENT", "PAID"), false);
      assert.strictEqual(constants.canTransition("PAYMENT_REVIEW", "PAID"), true);
    });

    await test("13 repeated declaration rejects changed payment details", async () => {
      db.reset(initialState());
      assert.strictEqual((await submit(declaration("TEST_ORDER_PENDING", "TEST_TX_SAME"))).success, true);
      const changed = await submit(declaration("TEST_ORDER_PENDING", "TEST_TX_DIFFERENT"));
      assert.strictEqual(changed.code, "PAYMENT_DECLARATION_ALREADY_EXISTS");
      assert.strictEqual(db.state.paymentTransactionClaims.length, 1);
    });

    await test("14 transaction conflict resumes an identical concurrent declaration", async () => {
      const committed = clone(db.state);
      db.reset(initialState());
      db.injectedTransaction = { state: committed, error: "ResourceUnavailable.TransactionConflict" };
      const result = await submit(declaration("TEST_ORDER_PENDING", "TEST_TX_SAME"));
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.data.alreadySubmitted, true);
      assert.strictEqual(db.state.paymentTransactionClaims.length, 1);
    });

    await test("15 duplicate-key race never assigns another order's transaction", async () => {
      db.reset(initialState([pendingOrder({ _id: "ORDER_A", orderNo: "A" }), pendingOrder({ _id: "ORDER_B", orderNo: "B" })]));
      assert.strictEqual((await submit(declaration("ORDER_A", "TEST_TX_SHARED"))).success, true);
      db.injectedTransaction = { state: clone(db.state), error: "E11000 duplicate key" };
      const result = await submit(declaration("ORDER_B", "TEST_TX_SHARED"));
      assert.strictEqual(result.code, "THIRD_PARTY_TRANSACTION_CONFLICT");
      assert.strictEqual(db.state.orders.find((item) => item._id === "ORDER_B").status, "PENDING_PAYMENT");
      assert.strictEqual(db.state.paymentTransactionClaims.length, 1);
    });

    await test("16 V3 checkout reaches shipment and exactly one seven-day receipt", async () => {
      for (const scenario of [{ configured: false, direct: true, lifetime: true, team: true, recruit: false },
        { configured: true, direct: false, lifetime: false, team: false, recruit: false },
        { configured: true, direct: true, lifetime: false, team: true, recruit: true }]) {
      const { configured, direct, lifetime, team, recruit } = scenario;
      const started = new Date("2026-08-01T00:00:00Z");
      const memberId = "V3_MEMBER:buyer";
      db.reset(initialState([]));
      db.state.users = [{ _id: "buyer", openid: db.openid, status: "active" }];
      db.state.addresses = [{ _id: "flow-address", openid: db.openid, receiverName: "测试", phone: "13800000000", province: "测试省", city: "测试市", district: "测试区", detailAddress: "测试路" }];
      db.state.v3EconomicMembers = [{ _id: memberId, userId: "buyer", domain: "V3", lifetimePerformanceFen: 0 }, { _id: "V3_MEMBER:parent", userId: "parent", domain: "V3", lifetimePerformanceFen: 0 }];
      db.state.v3InitialMemberIdentities = ["buyer", "parent"].map((userId) => ({ _id: `INITIAL_MEMBER:${userId}`, userId, memberId: `V3_MEMBER:${userId}`, domain: "V3", type: "INITIAL_MEMBER", level: "MEMBER", createdAt: started, effectiveAt: started }));
      db.state.v3ReferralCandidates = [{ _id: `V3_CANDIDATE:${memberId}`, domain: "V3", memberId, referrerMemberId: "V3_MEMBER:parent", createdAt: started, updatedAt: started }];
      db.state.wallets = [{ _id: "history", availableFen: 123 }];
      db.state.products = [{ _id: "mask", economicDomain: "V3", enabled: true, stock: 2, productType: "PACKAGE", packageCode: configured ? "NEW_PACKAGE" : "MASK", name: "测试套餐", priceFen: 45000,
        rewardConfig: { directEligible: !configured }, performanceConfig: { agentUpgradeEligible: !configured, teamPerformanceEligible: !configured, directRecruitEligible: false } }];
      checkoutFixture = { items: [{ productId: "mask", productType: "PACKAGE", packageCode: configured ? "NEW_PACKAGE" : "MASK", name: "测试套餐", quantity: 1, priceFen: 45000, subtotalFen: 45000,
        rewardConfig: { directEligible: !configured }, performanceConfig: { agentUpgradeEligible: !configured, teamPerformanceEligible: !configured, directRecruitEligible: false } }], goodsAmountFen: 45000, totalQuantity: 1 };
      const adminFile = path.join(ROOT, "cloudfunctions", "adminOrderApi", "index.js");
      const productFile = path.join(ROOT, "cloudfunctions", "productApi", "index.js");
      const adminProductFile = path.join(ROOT, "cloudfunctions", "adminProductApi", "index.js");
      const previousLoad = Module._load;
      let admin, adminProduct;
      try {
        Module._load = function(request, parent, isMain) {
          if (request === "wx-server-sdk" && parent && parent.filename === adminFile) return cloudMock;
          if (request === "wx-server-sdk" && parent && parent.filename === productFile) return cloudMock;
          if (request === "wx-server-sdk" && parent && parent.filename === adminProductFile) return cloudMock;
          if (request === "./adminIdentity" && parent && parent.filename === adminFile) return { isAdmin: async () => ({ isAdmin: true, identity: { uid: "test-admin" } }) };
          if (request === "./adminIdentity" && parent && parent.filename === adminProductFile) return { isAdmin: async () => ({ isAdmin: true, identity: { uid: "test-admin" } }) };
          return previousLoad.call(this, request, parent, isMain);
        };
        delete require.cache[require.resolve(adminFile)];
        admin = require(adminFile);
        delete require.cache[require.resolve(productFile)];
        realProductApi = require(productFile);
        delete require.cache[require.resolve(adminProductFile)];
        adminProduct = require(adminProductFile);
      } finally { Module._load = previousLoad; }
      const context = { namespace: TEST_ENV_ID };
      let productId = "mask";
      if (configured) {
        db.state.products = [];
        const productResult = await adminProduct.main({ action: "createProduct", product: { name: "测试套餐", packageCode: "NEW_PACKAGE", productType: "PACKAGE", priceFen: 45000, stock: 2, enabled: true,
          packageItems: [{ name: "测试商品", quantity: 1 }], rewardConfig: { directEligible: direct }, performanceConfig: { agentUpgradeEligible: lifetime, teamPerformanceEligible: team, directRecruitEligible: recruit } } }, context);
        assert.strictEqual(productResult.success, true);
        productId = productResult.data.productId;
      }
      const created = await orderApi.main({ action: "createOrder", clientRequestId: "flow-request", addressId: "flow-address", items: [{ productId, quantity: 1 }] }, context);
      assert.strictEqual(created.success, true);
      assert.strictEqual(created.data.order.packagePolicyVersion, configured ? "V3_CONFIGURED_PACKAGE_1" : undefined);
      assert.strictEqual(created.data.order.rewardConfigSnapshot.directEligible, direct);
      assert.strictEqual(created.data.order.performanceConfigSnapshot.agentUpgradeEligible, lifetime);
      assert.strictEqual(created.data.order.performanceConfigSnapshot.teamPerformanceEligible, team);
      assert.strictEqual(created.data.order.performanceConfigSnapshot.directRecruitEligible, recruit);
      const orderId = created.data.order._id;
      assert.strictEqual((await submit(declaration(orderId, "TEST_TX_FLOW"))).success, true);
      assert.ok(db.state.orders[0].paymentDeclaration.declaredAt instanceof Date);
      assert.ok(Number.isFinite(db.state.orders[0].paymentDeclaration.declaredAt.getTime()));
      const reviewDetail = await admin.main({ action: "getOrder", orderId }, context);
      assert.ok(reviewDetail.data.paymentReviewVersion);
      const paymentReviewVersion = reviewDetail.data.paymentReviewVersion;
      assert.strictEqual(db.state.products[0].stock, 2);
      const savedSnapshot = db.state.orders[0].performanceConfigSnapshot.agentUpgradeEligible;
      db.state.orders[0].performanceConfigSnapshot.agentUpgradeEligible = !savedSnapshot;
      const invalid = await admin.main({ action: "confirmPayment", orderId, paymentReviewVersion }, context);
      assert.strictEqual(invalid.code, "V3_PACKAGE_CONFIGURATION_NOT_READY");
      assert.strictEqual(db.state.products[0].stock, 2);
      assert.strictEqual(db.state.orders[0].status, "PAYMENT_REVIEW");
      db.state.orders[0].performanceConfigSnapshot.agentUpgradeEligible = savedSnapshot;
      db.failOrderUpdate = true;
      assert.strictEqual((await admin.main({ action: "confirmPayment", orderId, paymentReviewVersion }, context)).success, false);
      assert.strictEqual(db.state.products[0].stock, 2);
      assert.strictEqual(db.state.orders[0].status, "PAYMENT_REVIEW");
      db.failOrderUpdate = false;
      db.busyAttempts = 4;
      assert.strictEqual((await admin.main({ action: "confirmPayment", orderId, paymentReviewVersion }, context)).code, "TRANSACTION_BUSY");
      assert.strictEqual(db.state.products[0].stock, 2);
      assert.strictEqual(db.state.orders[0].status, "PAYMENT_REVIEW");
      db.injectedTransaction = { state: clone(db.state), error: "ResourceUnavailable.TransactionBusy" };
      assert.strictEqual((await admin.main({ action: "confirmPayment", orderId, paymentReviewVersion }, context)).success, true);
      assert.strictEqual(db.state.products[0].stock, 1);
      assert.strictEqual(db.state.v3EconomicMembers[0].referrerMemberId, undefined);
      assert.strictEqual((await admin.main({ action: "shipOrder", orderId, company: "测试物流", trackingNo: "TEST_TRACK" }, context)).success, true);
      // A purchased package can be taken off sale before its seven-day receipt.
      // Processing must use the order snapshot, not the current sale status.
      if (configured) db.state.products[0].enabled = false;
      const { autoReceiveV3Order } = require(path.join(ROOT, "cloudfunctions", "shared", "v3-auto-receipt.js"));
      const shippedAt = db.state.orders[0].shippedAt;
      const due = new Date(shippedAt.getTime() + 7 * 86400000);
      assert.strictEqual((await autoReceiveV3Order({ db, orderId, now: new Date(due.getTime() - 1), runtimeContext: context })).reason, "NOT_DUE");
      assert.strictEqual((await autoReceiveV3Order({ db, orderId, now: due, runtimeContext: context })).received, true);
      assert.strictEqual((await autoReceiveV3Order({ db, orderId, now: due, runtimeContext: context })).reason, "ALREADY_RECEIVED");
      assert.strictEqual(db.state.v3EconomicEvents.length, 1);
      assert.strictEqual(db.state.v3EconomicTasks.length, 5);
      assert.strictEqual(db.state.v3EconomicMembers[0].referrerMemberId, "V3_MEMBER:parent");
      assert.deepStrictEqual(db.state.v3EconomicEvents[0].ancestorMemberIds, ["V3_MEMBER:parent"]);
      const eventId = `ORDER_RECEIVED:${orderId}`;
      const { recordV3LifetimePerformance } = require(path.join(ROOT, "cloudfunctions", "shared", "v3-lifetime-performance.js"));
      const { createSimulatedDirectReward } = require(path.join(ROOT, "cloudfunctions", "shared", "v3-simulated-direct.js"));
      const { recordV3DirectRecruit } = require(path.join(ROOT, "cloudfunctions", "shared", "v3-direct-recruit.js"));
      assert.strictEqual((await recordV3LifetimePerformance({ db, eventId, runtimeContext: context })).ancestorCount, lifetime ? 1 : 0);
      assert.strictEqual((await createSimulatedDirectReward({ db, eventId, runtimeContext: context })).amountFen, direct ? 9000 : 0);
      assert.strictEqual(db.state.v3EconomicMembers[1].lifetimePerformanceFen, lifetime ? 45000 : 0);
      if (direct) assert.strictEqual(db.state.v3SimulatedDirectRewards[0].fundDomain, "TEST_SIMULATION");
      else assert.strictEqual((db.state.v3SimulatedDirectRewards || []).length, 0);
      assert.strictEqual((await recordV3DirectRecruit({ db, eventId, runtimeContext: context })).recorded, recruit);
      assert.strictEqual((db.state.v3DirectRecruitQualifications || []).length, recruit ? 1 : 0);
      assert.strictEqual((await createSimulatedDirectReward({ db, eventId, runtimeContext: context })).reason, "ALREADY_PROCESSED");
      assert.deepStrictEqual(db.state.wallets, [{ _id: "history", availableFen: 123 }]);
      checkoutFixture = null;
      realProductApi = null;
      }
    });
    await test("17 formal checkout and declaration isolate environments, claims and inventory", async () => {
      const oldRelease = process.env.V3_FORMAL_ORDER_RELEASE;
      const oldReview = process.env.V3_FORMAL_PAYMENT_REVIEW;
      const originalServerDate = db.serverDate;
      try {
        db.serverDate = () => new Date();
        process.env.TCB_ENV = FORMAL_ENV_ID;
        delete process.env.V3_FORMAL_ORDER_RELEASE;
        db.reset(initialState([]));
        const started = new Date("2026-08-01T00:00:00Z");
        db.state.users = [{ _id: "buyer", openid: db.openid, status: "active" }];
        db.state.addresses = [{ _id: "flow-address", openid: db.openid, receiverName: "测试", phone: "13800000000", province: "测试省", city: "测试市", district: "测试区", detailAddress: "测试路" }];
        db.state.v3EconomicMembers = [{ _id: "V3_MEMBER:buyer", userId: "buyer", domain: "V3", fundDomain: "FORMAL", isTestData: false }];
        db.state.v3InitialMemberIdentities = [{ _id: "INITIAL_MEMBER:buyer", userId: "buyer", memberId: "V3_MEMBER:buyer",
          domain: "V3", fundDomain: "FORMAL", isTestData: false, type: "INITIAL_MEMBER", level: "MEMBER", createdAt: started, effectiveAt: started }];
        const { followingMonth, receiptMonth } = require("../../cloudfunctions/shared/v3-receipt-month-fence");
        const businessStartAt = new Date();
        db.state.v3MonthlyPromotionControl = [{ _id: "V3_PROMOTION_CONTROL", domain: "V3", fundDomain: "FORMAL", isTestData: false,
          businessStartAt, firstMonth: followingMonth(receiptMonth(businessStartAt)),
          receiptWritersFenced: true, approvalWritersFenced: true, previousInstancesDrained: true }];
        const { weeklySettlementDate } = require("../../cloudfunctions/shared/v3-weekly-period");
        db.state.v3WeeklySettlementControl = [{ _id: "V3_WEEK_CONTROL", domain: "V3", fundDomain: "FORMAL", isTestData: false,
          fenceStartedAt: businessStartAt, firstFormalDirectWeek: weeklySettlementDate(businessStartAt),
          receiptWritersFenced: true, previousInstancesDrained: true }];
        db.state.products = [{ _id: "mask", economicDomain: "V3", enabled: true, stock: 2, productType: "PACKAGE", packageCode: "MASK",
          priceFen: 45000, rewardConfig: { directEligible: true },
          performanceConfig: { agentUpgradeEligible: true, teamPerformanceEligible: true, directRecruitEligible: false } }];
        realProductApi = require(path.join(ROOT, "cloudfunctions", "productApi", "index.js"));
        const create = { action: "createOrder", addressId: "flow-address", items: [{ productId: "mask", quantity: 1 }],
          clientRequestId: "formal-order-001", expectedGoodsAmountFen: 45000, fundDomain: "TEST_SIMULATION", isTestData: true };
        const call = (event) => orderApi.main(event, { namespace: FORMAL_ENV_ID });
        assert.strictEqual((await call({ ...create, V3_FORMAL_ORDER_RELEASE: "enabled" })).code, "TEST_ENVIRONMENT_REQUIRED");
        process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
        assert.strictEqual((await call(create)).code, "PAYMENT_CONFIG_UNAVAILABLE");
        const config = { _id: "formal-payment-config", key: "v3FormalThirdPartyPayment", domain: "V3", fundDomain: "FORMAL", enabled: true,
          value: { qrCodeImage: `cloud://${FORMAL_ENV_ID}.fixture/payment/qr.png` } };
        db.state.systemSettings.push(config);
        assert.strictEqual((await call(create)).code, "PAYMENT_CONFIG_UNAVAILABLE");
        config.isTestData = true;
        assert.strictEqual((await call(create)).code, "PAYMENT_CONFIG_UNAVAILABLE");
        assert.strictEqual(db.state.orders.length, 0);
        config.isTestData = false;
        db.state.systemSettings.push({ ...config, _id: "duplicate-formal-payment-config" });
        assert.strictEqual((await call(create)).code, "PAYMENT_CONFIG_UNAVAILABLE");
        db.state.systemSettings.pop();
        const qr = config.value.qrCodeImage;
        config.value.qrCodeImage = `cloud://${TEST_ENV_ID}.fixture/payment/qr.png`;
        assert.strictEqual((await call(create)).code, "PAYMENT_CONFIG_UNAVAILABLE");
        config.value.qrCodeImage = qr;
        const weekControl = db.state.v3WeeklySettlementControl[0];
        db.state.v3WeeklySettlementControl = [];
        assert.strictEqual((await call(create)).code, "FORMAL_ORDER_NOT_READY");
        db.state.v3WeeklySettlementControl = [weekControl];
        const monthControl = db.state.v3MonthlyPromotionControl[0];
        monthControl.approvalWritersFenced = false;
        assert.strictEqual((await call(create)).code, "FORMAL_ORDER_NOT_READY");
        monthControl.approvalWritersFenced = true;
        const firstMonth = monthControl.firstMonth;
        monthControl.firstMonth = followingMonth(firstMonth);
        assert.strictEqual((await call(create)).code, "FORMAL_ORDER_NOT_READY");
        monthControl.firstMonth = firstMonth;
        const activeMonth = receiptMonth(businessStartAt);
        const activeWeek = weeklySettlementDate(businessStartAt);
        const formalPeriod = { domain: "V3", fundDomain: "FORMAL", isTestData: false, revision: 0 };
        db.state.v3ReceiptMonths = [{ ...formalPeriod, _id: `V3_RECEIPT_MONTH:${activeMonth}`, month: activeMonth, status: "CLOSED" }];
        assert.strictEqual((await call(create)).code, "FORMAL_ORDER_NOT_READY");
        db.state.v3ReceiptMonths = [];
        db.state.v3ReceiptWeeks = [{ ...formalPeriod, _id: `V3_RECEIPT_WEEK:${activeWeek}`, week: activeWeek,
          status: "OPEN", boundaryCount: 0, fundDomain: "TEST_SIMULATION", isTestData: true }];
        assert.strictEqual((await call(create)).code, "FORMAL_ORDER_NOT_READY");
        db.state.v3ReceiptWeeks = [];
        assert.strictEqual(db.state.orders.length, 0);
        db.state.products[0].isTestData = true;
        assert.strictEqual((await call(create)).code, "V3_PRODUCT_REQUIRED");
        db.state.products[0].isTestData = false;
        assert.strictEqual((await call(create)).code, "V3_PRODUCT_REQUIRED");
        assert.strictEqual(db.state.orders.length, 0);
        db.state.products[0].fundDomain = "FORMAL";
        db.state.v3InitialMemberIdentities[0].isTestData = true;
        assert.strictEqual((await call(create)).code, "V3_MEMBER_NOT_READY");
        db.state.v3InitialMemberIdentities[0].isTestData = false;
        db.beforeNextTransaction = (state) => { state.systemSettings.find((row) => row._id === config._id).enabled = false; };
        const interruptedCheckout = await call({ ...create, clientRequestId: "formal-order-paused-before-write" });
        assert.strictEqual(interruptedCheckout.code, "PAYMENT_CONFIG_UNAVAILABLE");
        assert.strictEqual(db.state.orders.length, 0);
        assert.strictEqual(db.state.products[0].stock, 2);
        db.state.systemSettings.find((row) => row._id === config._id).enabled = true;
        const created = await call(create);
        assert.strictEqual(created.success, true, JSON.stringify(created));
        const orderId = created.data.order._id;
        assert.strictEqual(created.data.order.fundDomain, "FORMAL");
        assert.strictEqual(created.data.order.isTestData, false);
        assert.strictEqual((await call(create)).data.duplicated, true);
        assert.strictEqual((await call({ action: "getPaymentInfo", orderId })).data.paymentConfig.qrCodeImage, config.value.qrCodeImage);
        async function assertDeclarationOnly() {
          const result = await call({ action: "getPaymentInfo", orderId });
          assert.strictEqual(result.success, true, JSON.stringify(result));
          assert.deepStrictEqual(result.data.paymentConfig, { testOnly: false, fundDomain: "FORMAL", declarationOnly: true });
        }
        db.state.v3ReceiptWeeks = [{ ...formalPeriod, _id: `V3_RECEIPT_WEEK:${activeWeek}`, week: activeWeek, status: "CLOSED", boundaryCount: 0 }];
        await assertDeclarationOnly();
        db.state.v3ReceiptWeeks = [];
        const storedConfig = db.state.systemSettings.find((row) => row._id === config._id);
        storedConfig.isTestData = true;
        await assertDeclarationOnly();
        assert.strictEqual(db.state.orders[0].status, "PENDING_PAYMENT");
        storedConfig.isTestData = false;
        storedConfig.enabled = false;
        await assertDeclarationOnly();
        assert.strictEqual((await call({ ...create, clientRequestId: "formal-order-paused" })).code, "PAYMENT_CONFIG_UNAVAILABLE");
        const pausedRetry = await call(create);
        assert.strictEqual(pausedRetry.data.duplicated, true);
        assert.strictEqual(pausedRetry.data.order._id, orderId);
        storedConfig.enabled = true;
        const liveWeekControl = db.state.v3WeeklySettlementControl[0];
        liveWeekControl.isTestData = true;
        await assertDeclarationOnly();
        assert.strictEqual((await call(create)).data.duplicated, true);
        liveWeekControl.isTestData = false;
        assert.strictEqual((await call(declaration(orderId))).code, "INVALID_THIRD_PARTY_TRANSACTION");
        const formalDeclaration = { ...declaration(orderId, "FORMAL-FIXTURE-001"), amountFen: 1 };
        assert.strictEqual((await call(formalDeclaration)).code, "INVALID_PAYMENT_PROOF");
        assert.strictEqual((await call({ ...formalDeclaration,
          proofImage: `cloud://${FORMAL_ENV_ID}.fixture/payment-proofs/another-order/proof.png` })).code, "INVALID_PAYMENT_PROOF");
        assert.strictEqual(db.state.paymentTransactionClaims.length, 0);
        formalDeclaration.proofImage = `cloud://${FORMAL_ENV_ID}.fixture/payment-proofs/${orderId}/proof.png`;
        liveWeekControl.isTestData = true;
        storedConfig.enabled = false;
        assert.strictEqual((await call(formalDeclaration)).success, true);
        db.state.systemSettings.find((row) => row._id === config._id).enabled = true;
        db.state.v3WeeklySettlementControl[0].isTestData = false;
        assert.strictEqual((await call(formalDeclaration)).data.alreadySubmitted, true);
        await assertDeclarationOnly();
        assert.strictEqual(db.state.orders[0].status, "PAYMENT_REVIEW");
        assert.strictEqual(db.state.orders[0].paymentDeclaration.amountFen, 45000);
        assert.strictEqual(db.state.paymentTransactionClaims.length, 1);
        assert.strictEqual(db.state.paymentTransactionClaims[0].fundDomain, "FORMAL");
        assert.strictEqual(db.state.products[0].stock, 2);
        assert.strictEqual((db.state.v3FormalPaymentEvidence || []).length, 0);
        const second = await call({ ...create, clientRequestId: "formal-order-002" });
        const secondOrderId = second.data.order._id;
        assert.strictEqual((await call({ ...formalDeclaration, orderId: secondOrderId,
          proofImage: `cloud://${FORMAL_ENV_ID}.fixture/payment-proofs/${secondOrderId}/proof.png` })).code, "THIRD_PARTY_TRANSACTION_CONFLICT");
        const admin = require(path.join(ROOT, "cloudfunctions", "adminOrderApi", "index.js"));
        const ctx = { namespace: FORMAL_ENV_ID };
        const returnedDeclaration = { ...formalDeclaration, orderId: secondOrderId, thirdPartyTransactionNo: "FORMAL-FIXTURE-RETURN",
          proofImage: `cloud://${FORMAL_ENV_ID}.fixture/payment-proofs/${secondOrderId}/proof.png` };
        assert.strictEqual((await call(returnedDeclaration)).success, true);
        const pending = await admin.main({ action: "getOrder", orderId: secondOrderId }, ctx);
        const reject = { action: "rejectFormalPaymentDeclaration", orderId: secondOrderId,
          paymentReviewVersion: pending.data.paymentReviewVersion, reason: "测试未核实到账" };
        assert.strictEqual((await admin.main(reject, ctx)).code, "INVALID_REQUEST");
        process.env.V3_FORMAL_PAYMENT_REVIEW = "enabled";
        assert.strictEqual((await admin.main({ ...reject, paymentReviewVersion: "stale" }, ctx)).code, "PAYMENT_DECLARATION_CHANGED");
        const findReturnedClaim = () => db.state.paymentTransactionClaims.find((row) => row.orderId === secondOrderId);
        findReturnedClaim().isTestData = true;
        assert.strictEqual((await admin.main(reject, ctx)).code, "THIRD_PARTY_TRANSACTION_CONFLICT");
        assert.strictEqual(findReturnedClaim().status, "ACTIVE");
        findReturnedClaim().isTestData = false;
        db.state.v3FormalPaymentEvidence = [{ _id: `V3_FORMAL_PAYMENT:${secondOrderId}` }];
        assert.strictEqual((await admin.main(reject, ctx)).code, "V3_FORMAL_PAYMENT_EVIDENCE_CONFLICT");
        assert.strictEqual(findReturnedClaim().status, "ACTIVE");
        db.state.v3FormalPaymentEvidence = [];
        db.failOrderUpdate = true;
        assert.strictEqual((await admin.main(reject, ctx)).code, "INTERNAL_ERROR");
        db.failOrderUpdate = false;
        assert.strictEqual(findReturnedClaim().status, "ACTIVE");
        assert.strictEqual(db.state.orders.find((row) => row._id === secondOrderId).status, "PAYMENT_REVIEW");
        const returned = await admin.main(reject, ctx);
        assert.strictEqual(returned.success, true, JSON.stringify(returned));
        assert.strictEqual(returned.data.order.status, "PENDING_PAYMENT");
        assert.deepStrictEqual(returned.data.order.expiresAt, pending.data.order.expiresAt);
        assert.strictEqual(returned.data.order.paymentDeclarationHistory.length, 1);
        assert.strictEqual(findReturnedClaim().status, "RELEASED");
        assert.strictEqual(db.state.adminAuditLogs.at(-1).operationReason, reject.reason);
        assert.strictEqual(db.state.products[0].stock, 2);
        assert.strictEqual((db.state.v3FormalPaymentEvidence || []).length, 0);
        assert.strictEqual((await call(returnedDeclaration)).success, true);
        const secondReview = await admin.main({ action: "getOrder", orderId: secondOrderId }, ctx);
        assert.strictEqual((await admin.main({ ...reject, paymentReviewVersion: secondReview.data.paymentReviewVersion }, ctx)).success, true);
        assert.strictEqual((await call({ action: "cancelOrder", orderId: secondOrderId })).data.order.status, "CLOSED");
        const review = await admin.main({ action: "getOrder", orderId }, ctx);
        const confirmed = await admin.main({ action: "confirmFormalPayment", orderId, paymentReviewVersion: review.data.paymentReviewVersion,
          actualAmountFen: 45000, bankReceivedDate: "2026-10-01", bankVoucherRef: "offline-archived-slip", actualTransactionNo: formalDeclaration.thirdPartyTransactionNo }, ctx);
        assert.strictEqual(confirmed.success, true, JSON.stringify(confirmed));
        assert.strictEqual(db.state.products[0].stock, 1);
        assert.strictEqual(db.state.orders[0].paymentReview.evidenceId, db.state.v3FormalPaymentEvidence[0]._id);
        const invalidPayment = clone(db.state.v3FormalPaymentEvidence[0]);
        db.state.v3FormalPaymentEvidence[0].isTestData = true;
        const shipment = { action: "shipOrder", orderId, company: "测试物流", trackingNo: "FORMAL-FIXTURE-SHIP" };
        assert.strictEqual((await admin.main(shipment, ctx)).code, "V3_FORMAL_PAYMENT_EVIDENCE_INVALID");
        db.state.v3FormalPaymentEvidence[0] = invalidPayment;
        assert.strictEqual((await admin.main(shipment, ctx)).data.order.status, "SHIPPED");
        assert.strictEqual((await admin.main({ action: "processV3DueReceipt", orderId }, ctx)).data.receipt.reason, "NOT_DUE");
        const received = await call({ action: "confirmReceipt", orderId });
        assert.strictEqual(received.success, true, JSON.stringify(received));
        assert.strictEqual(received.data.order.receiptTrigger, "MEMBER");
        assert.strictEqual((await call({ action: "confirmReceipt", orderId })).success, true);
        assert.strictEqual(db.state.v3EconomicEvents.length, 1);
        assert.strictEqual(db.state.v3EconomicEvents[0].fundDomain, "FORMAL");
        assert.deepStrictEqual(db.state.v3EconomicTasks.map((task) => task.kind), ["LIFETIME", "DIRECT_RECRUIT", "MARKET_FORMAL"]);
        assert.strictEqual(db.state.v3ReceiptWeeks[0].fundDomain, "FORMAL");
        assert.strictEqual(db.state.v3ReceiptMonths[0].revision, 1);
        const retried = await admin.main({ action: "processV3DueReceipt", orderId }, ctx);
        assert.strictEqual(retried.data.economicProcessingComplete, true, JSON.stringify(retried.data.processing));
        assert.deepStrictEqual(Object.keys(retried.data.processing), ["lifetime", "directRecruit", "marketFormal"]);
        const afterGrowth = await admin.main({ action: "getOrder", orderId }, ctx);
        assert.deepStrictEqual(afterGrowth.data.receiptTasks.map((task) => task.status), ["DONE", "DONE", "DONE"]);
        process.env.TCB_ENV = TEST_ENV_ID;
        assert.strictEqual((await orderApi.main(declaration(orderId), { namespace: TEST_ENV_ID })).code, "V3_ORDER_DOMAIN_MISMATCH");
      } finally {
        db.serverDate = originalServerDate;
        realProductApi = null;
        if (oldRelease === undefined) delete process.env.V3_FORMAL_ORDER_RELEASE;
        else process.env.V3_FORMAL_ORDER_RELEASE = oldRelease;
        if (oldReview === undefined) delete process.env.V3_FORMAL_PAYMENT_REVIEW;
        else process.env.V3_FORMAL_PAYMENT_REVIEW = oldReview;
      }
    });
  } finally {
    if (previousTcbEnv === undefined) delete process.env.TCB_ENV; else process.env.TCB_ENV = previousTcbEnv;
    if (previousNamespace === undefined) delete process.env.SCF_NAMESPACE; else process.env.SCF_NAMESPACE = previousNamespace;
  }
  console.log(`Payment declaration: ${passed}/19 passed`);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
