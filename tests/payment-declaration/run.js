const assert = require("assert");
const Module = require("module");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const ORDER_API = path.join(ROOT, "cloudfunctions", "orderApi", "index.js");
const TEST_ENV_ID = "zhenyan-test-d2grtc0azb3718b06";
const SET_MARKER = "__TEST_DB_COMMAND_SET__";

function clone(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  }
  return value;
}

function matches(document, query) {
  return Object.entries(query || {}).every(([key, value]) => document[key] === value);
}

function applyUpdate(document, data) {
  Object.entries(data || {}).forEach(([field, value]) => {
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
    command: {
      set(value) { return { [SET_MARKER]: true, value }; }
    },
    serverDate() { return new Date("2026-08-30T00:00:00.000Z"); },
    reset(state) {
      this.state = clone(state);
      this.failOrderUpdate = false;
      this.failClaimCreate = false;
    },
    collection(name) { return collectionApi(this, this.state, name); },
    async runTransaction(callback) {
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
      if (rows.some((row) => row._id === data._id)) {
        const error = new Error("DUPLICATE_KEY");
        error.code = "DUPLICATE_KEY";
        throw error;
      }
      rows.push(clone(data));
      return { _id: data._id };
    }
  };
}

function pendingOrder(overrides = {}) {
  return Object.assign({
    _id: "TEST_ORDER_PENDING",
    orderNo: "TEST_ORDER_PENDING_NO",
    openid: "TEST_OPENID_BUYER",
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
const cloudMock = {
  DYNAMIC_CURRENT_ENV: Symbol("DYNAMIC_CURRENT_ENV"),
  init() {},
  database() { return db; },
  getWXContext() { return { OPENID: db.openid }; },
  async callFunction() { throw new Error("UNEXPECTED_CLOUD_FUNCTION_CALL"); }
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
  } finally {
    if (previousTcbEnv === undefined) delete process.env.TCB_ENV; else process.env.TCB_ENV = previousTcbEnv;
    if (previousNamespace === undefined) delete process.env.SCF_NAMESPACE; else process.env.SCF_NAMESPACE = previousNamespace;
  }
  console.log(`Payment declaration: ${passed}/12 passed`);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
