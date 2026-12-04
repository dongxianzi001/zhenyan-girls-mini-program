const assert = require("node:assert/strict");
const Module = require("node:module");
const { database } = require("../v3-weekly-source-scan/run");
const { createFormalWithdrawRequest } = require("../../cloudfunctions/shared/withdraw-service");

const FORMAL_ENV = "cloud1-d0gg4j781065160fc";
const TEST_ENV = "zhenyan-test-d2grtc0azb3718b06";
const domain = { domain: "V3", fundDomain: "FORMAL", isTestData: false, userId: "member", memberId: "V3_MEMBER:member" };
const state = {
  users: [{ _id: "member", nickname: "测试会员" }],
  systemSettings: [{ ...domain, _id: "V3_FORMAL_WITHDRAW_RULES", enabled: true }],
  v3FormalWallets: [{ ...domain, _id: "V3_FORMAL_WALLET:V3_MEMBER:member", availableBalanceFen: 30000, frozenBalanceFen: 0 }],
  v3FormalWithdrawRequests: [{ ...domain, _id: "simulated", isTestData: true }],
  v3FormalWalletEntries: [], v3FormalWithdrawAudit: [], v3FormalWithdrawPaymentRefs: [],
  wallets: [], walletRecords: [],
  withdrawRequests: [{ _id: "historical", userId: "member", status: "PENDING", externalPaymentReference: "fixture-private-reference",
    accountInfoSnapshot: { bankCardNo: "1111222233334444", phone: "13812345678", payeeName: "历史收款人" } }]
};
const localDb = database(state);
const db = { ...localDb, command: { ...localDb.command, in: (values) => ({ in: values }) }, collection(name) {
  const collection = localDb.collection(name);
  const originalWhere = collection.where;
  collection.where = (query) => {
    if (Array.isArray(query._id?.in)) {
      return { limit: () => ({ get: async () => ({ data: state[name].filter((row) => query._id.in.includes(row._id)) }) }) };
    }
    collection.count = async () => ({ total: state[name].filter((row) => Object.entries(query).every(([key, value]) => row[key] === value)).length });
    return originalWhere(query);
  };
  return collection;
} };
const files = new Map();
const cloud = { init() {}, database: () => db,
  async uploadFile({ cloudPath, fileContent }) {
    const fileID = `cloud://${FORMAL_ENV}.fixture-bucket/${cloudPath}`;
    files.set(fileID, fileContent);
    return { fileID };
  },
  async downloadFile({ fileID }) { return { fileContent: files.get(fileID) }; }
};
let adminUid = "";
const identity = { isAdmin: async () => ({ isAdmin: Boolean(adminUid), identity: { uid: adminUid } }) };
let api;
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return cloud;
    if (name === "./adminIdentity") return identity;
    return originalRequire.apply(this, arguments);
  };
  api = require("../../cloudfunctions/adminRewardApi/index");
} finally { Module.prototype.require = originalRequire; }

async function main() {
  const keys = ["TCB_ENV", "SCF_NAMESPACE", "V3_FORMAL_WALLET_RELEASE", "V3_FORMAL_ADMIN_RELEASE", "V3_FORMAL_ORDER_RELEASE", "V3_FORMAL_BANK_CARD_KEY"];
  const previous = keys.map((key) => process.env[key]);
  const call = (action, data = {}, namespace = FORMAL_ENV) => api.main({ action, ...data }, { namespace });
  try {
    for (const key of keys) delete process.env[key];
    assert.equal((await call("listWithdrawRequests", { V3_FORMAL_WALLET_RELEASE: "enabled" })).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env.V3_FORMAL_WALLET_RELEASE = "enabled";
    process.env.TCB_ENV = TEST_ENV;
    assert.equal((await call("startWithdrawPayment", {}, TEST_ENV)).code, "WITHDRAW_SOURCE_UNVERIFIED");
    adminUid = "first-admin";
    const testList = await call("listWithdrawRequests", {}, TEST_ENV);
    assert.equal(testList.data.list[0].accountInfoSnapshot.bankCardNo, "**** 4444");
    const testDetail = await call("getWithdrawRequestDetail", { withdrawId: "historical" }, TEST_ENV);
    assert.equal(testDetail.data.request.accountInfoSnapshot.phone, "138****5678");
    assert.equal(testDetail.data.request.externalPaymentReference, undefined);
    const testExport = await call("exportWithdrawRequests", {}, TEST_ENV);
    assert.equal(testExport.data.list[0].accountInfoSnapshot.bankCardNo, "**** 4444");
    adminUid = "";
    process.env.TCB_ENV = FORMAL_ENV;
    assert.equal((await call("listWithdrawRequests")).code, "ADMIN_FORBIDDEN");
    adminUid = "first-admin";
    delete process.env.V3_FORMAL_WALLET_RELEASE;
    process.env.V3_FORMAL_ADMIN_RELEASE = "enabled";
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    const historicalList = await call("listWithdrawRequests");
    assert.equal(historicalList.success, true);
    assert.equal(historicalList.data.formalMode, undefined);
    assert.deepEqual(historicalList.data.list[0].accountInfoSnapshot, {
      payeeName: "历史收款人", bankName: undefined, bankCardNo: "**** 4444", phone: "138****5678"
    });
    const historyDetail = await call("getWithdrawRequestDetail", { withdrawId: "historical" });
    assert.equal(historyDetail.data.request.accountInfoSnapshot.bankCardNo, "**** 4444");
    assert.equal(historyDetail.data.request.externalPaymentReference, undefined);
    const historyExport = await call("exportWithdrawRequests");
    assert.equal(historyExport.data.list[0].accountInfoSnapshot.bankCardNo, "**** 4444");
    assert.equal(historyExport.data.list[0].externalPaymentReference, undefined);
    assert.equal((await call("startWithdrawPayment", { withdrawId: "historical" })).code, "INVALID_REQUEST");
    adminUid = "";
    assert.equal((await call("listWithdrawRequests", { scope: "HISTORY" })).code, "ADMIN_FORBIDDEN");
    adminUid = "first-admin";
    process.env.V3_FORMAL_WALLET_RELEASE = "enabled";
    assert.equal((await call("adjustWallet")).code, "INVALID_REQUEST");
    assert.equal((await call("rejectWithdraw", { withdrawId: "historical", scope: "HISTORY" })).code, "INVALID_REQUEST");
    assert.deepEqual((await call("listWithdrawRequests", { scope: "HISTORY" })).data.list.map((row) => row._id), ["historical"]);
    process.env.V3_FORMAL_BANK_CARD_KEY = "1a".repeat(32);
    const accountInfo = { payeeName: "测试收款人", bankName: "测试银行", bankCardNo: "000000001234", phone: "10000000000" };
    const submit = (clientRequestId) => createFormalWithdrawRequest({ db, userId: "member", amountFen: 10000, clientRequestId,
      accountReference: { id: "fixture-card", revision: 1 }, resolveAccount: async () => accountInfo });
    const { requestId: withdrawId } = await submit("admin-fixture-01");
    const stored = state.v3FormalWithdrawRequests.find((row) => row._id === withdrawId);
    assert.ok(stored.accountInfoEncrypted);
    assert.doesNotMatch(JSON.stringify(stored), /000000001234|10000000000/);
    const list = (await call("listWithdrawRequests")).data;
    assert.equal(list.formalMode, true);
    assert.deepEqual(list.list.map((row) => row._id), [withdrawId]);
    assert.equal(list.list[0].accountInfoSnapshot.bankCardNo, "**** 1234");
    assert.equal(list.list[0].accountInfoEncrypted, undefined);
    assert.equal((await call("getWithdrawRequestDetail", { withdrawId: "simulated" })).code, "WITHDRAW_NOT_FOUND");
    assert.equal((await call("startWithdrawReview", { withdrawId })).data.status, "UNDER_REVIEW");
    assert.equal((await call("approveWithdraw", { withdrawId })).data.status, "APPROVED");
    assert.equal((await call("startWithdrawPayment", { withdrawId })).data.changed, true);
    const details = await call("getWithdrawRequestDetail", { withdrawId });
    assert.equal(details.data.canRegisterPayment, true);
    assert.equal(details.data.request.accountInfoSnapshot.bankCardNo, accountInfo.bankCardNo);
    assert.equal(details.data.request.accountInfoEncrypted, undefined);
    adminUid = "second-admin";
    assert.equal((await call("startWithdrawPayment", { withdrawId })).data.changed, false);
    assert.equal((await call("getWithdrawRequestDetail", { withdrawId })).data.request.accountInfoSnapshot.bankCardNo, "**** 1234");
    assert.equal((await call("markWithdrawPaid", { withdrawId })).code, "V3_FORMAL_PAYMENT_OPERATOR_MISMATCH");
    adminUid = "first-admin";
    const payment = { withdrawId, paymentMethod: "银行卡", externalPaidAt: "2026-10-28T00:10:00Z",
      externalPaymentReference: "bank-fixture-01", evidenceRef: "evidence-fixture-01", externalPaidAmountFen: 10000 };
    assert.equal((await call("markWithdrawPaid", { ...payment, externalPaidAmountFen: undefined })).code, "INVALID_PAYMENT_EVIDENCE");
    assert.equal((await call("markWithdrawPaid", payment)).data.status, "PAID");
    assert.equal((await call("markWithdrawPaid", payment)).data.changed, false);
    const paid = (await call("getWithdrawRequestDetail", { withdrawId })).data;
    assert.equal(paid.request.evidenceRef, payment.evidenceRef);
    assert.equal(paid.request.externalPaidAmountFen, payment.externalPaidAmountFen);
    const paidList = (await call("listWithdrawRequests", { status: "PAID" })).data.list;
    assert.equal(paidList[0].evidenceRef, undefined);
    assert.equal(paidList[0].externalPaymentReference, undefined);
    assert.deepEqual(paid.walletRecords.map((row) => row.recordType), ["WITHDRAW_FREEZE", "WITHDRAW_COMPLETE"]);
    assert.deepEqual(paid.audit.map((row) => row.toStatus), ["UNDER_REVIEW", "APPROVED", "PAYING", "PAID"]);
    assert.equal(paid.canRegisterPayment, false);
    const rejected = await submit("admin-fixture-02");
    assert.equal((await call("rejectWithdraw", { withdrawId: rejected.requestId, auditRemark: "测试驳回" })).data.status, "REJECTED");
    assert.equal(state.v3FormalWallets[0].availableBalanceFen, 20000);
    assert.equal(state.v3FormalWallets[0].frozenBalanceFen, 0);
    assert.equal(state.withdrawRequests[0].status, "PENDING");
    const failedId = (await submit("bank-failure-fixture")).requestId;
    for (const action of ["startWithdrawReview", "approveWithdraw", "startWithdrawPayment"])
      assert.equal((await call(action, { withdrawId: failedId })).success, true);
    assert.equal((await call("markWithdrawPaymentFailed", { withdrawId: failedId, auditRemark: "银行处理失败" })).data.status, "PAYMENT_FAILED");
    assert.equal(state.v3FormalWallets[0].frozenBalanceFen, 10000);
    const verify = { withdrawId: failedId, auditRemark: "已向银行核实未扣款", bankResult: "NO_DEBIT", bankResultRef: "bank-confirm-fixture" };
    assert.equal((await call("returnUnpaidWithdrawal", { ...verify, bankResultRef: {} })).success, false);
    assert.equal((await call("returnUnpaidWithdrawal", { ...verify, bankResult: "UNKNOWN" })).success, false);
    assert.equal(state.v3FormalWallets[0].frozenBalanceFen, 10000);
    assert.equal((await call("returnUnpaidWithdrawal", verify)).data.status, "RETURNED");
    assert.equal((await call("returnUnpaidWithdrawal", verify)).data.changed, false);
    assert.equal((await call("returnUnpaidWithdrawal", { ...verify, bankResultRef: "different" })).success, false);
    assert.equal(state.v3FormalWallets[0].availableBalanceFen, 20000);
    assert.equal(state.v3FormalWallets[0].frozenBalanceFen, 0);
    const withProof = (await submit("admin-fixture-03")).requestId;
    await call("startWithdrawReview", { withdrawId: withProof });
    await call("approveWithdraw", { withdrawId: withProof });
    await call("startWithdrawPayment", { withdrawId: withProof });
    assert.equal((await call("markWithdrawPaymentFailed", { withdrawId: withProof, auditRemark: "银行结果待核对" })).data.status, "PAYMENT_FAILED");
    assert.equal(state.v3FormalWallets[0].frozenBalanceFen, 10000);
    const proofImageBase64 = Buffer.from("89504e470d0a1a0a00112233", "hex").toString("base64");
    const proofPayment = { ...payment, withdrawId: withProof, externalPaymentReference: "bank-fixture-03", evidenceRef: "",
      proofImageBase64, proofMimeType: "image/png" };
    adminUid = "second-admin";
    assert.equal((await call("markWithdrawPaid", proofPayment)).code, "V3_FORMAL_PAYMENT_OPERATOR_MISMATCH");
    assert.equal(files.size, 0);
    adminUid = "first-admin";
    assert.equal((await call("markWithdrawPaid", proofPayment)).data.status, "PAID");
    assert.equal((await call("markWithdrawPaid", proofPayment)).data.changed, false);
    assert.equal(files.size, 1);
    assert.equal(state.v3FormalWalletEntries.filter(row => row.requestId === withProof && row.type === "WITHDRAW_COMPLETE").length, 1);
    const proofDetails = (await call("getWithdrawRequestDetail", { withdrawId: withProof })).data;
    assert.equal(proofDetails.request.hasProofImage, true);
    assert.equal(proofDetails.request.evidenceRef, undefined);
    assert.deepEqual((await call("getWithdrawPayoutProof", { withdrawId: withProof })).data,
      { base64: proofImageBase64, mimeType: "image/png" });
    adminUid = "";
    assert.equal((await call("getWithdrawPayoutProof", { withdrawId: withProof })).code, "ADMIN_FORBIDDEN");
    process.env.TCB_ENV = TEST_ENV;
    assert.notEqual((await call("getWithdrawPayoutProof", { withdrawId: withProof }, TEST_ENV)).success, true);
    console.log("Formal admin workflow mock: environment, permission, claim, evidence and history isolation passed");
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
