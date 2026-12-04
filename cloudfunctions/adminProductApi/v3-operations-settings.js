const { createHash } = require("node:crypto");
const { formalCloudFile } = require("./_shared/v3-formal-order-runtime");
const { TEST_ENV_ID } = require("./_shared/test-runtime");
const { runTransactionWithRetry } = require("./_shared/transaction-retry");

const SETTINGS = "systemSettings";
const AUDIT = "adminAuditLogs";
const stockId = "V3_OPERATIONS_STOCK_THRESHOLD";
const withdrawId = "V3_FORMAL_WITHDRAW_RULES";
const paymentKey = "v3FormalThirdPartyPayment";

function reject(code, message) {
  throw Object.assign(new Error(message), { code, isBusinessError: true });
}

const scopeFor = (formal) => ({ domain: "V3", fundDomain: formal ? "FORMAL" : "TEST_SIMULATION", isTestData: !formal });

async function setting(source, query, scope) {
  const rows = (await source.collection(SETTINGS).where(query).limit(2).get()).data;
  const row = rows[0];
  if (rows.length > 1 || (row && Object.entries(scope).some(([key, value]) => row[key] !== value))) {
    reject("SETTINGS_SCOPE_INVALID", "运营设置的数据范围异常，请联系管理员");
  }
  return row;
}

async function getV3StockThreshold(source, formal) {
  const row = await setting(source, { _id: stockId }, scopeFor(formal));
  return Number.isInteger(row?.value) && row.value >= 0 ? row.value : 5;
}

async function read(source, formal) {
  const scope = scopeFor(formal);
  const payment = await setting(source, { key: formal ? paymentKey : "v3TestOperationsPayment" }, scope);
  const withdraw = await setting(source, { _id: formal ? withdrawId : "V3_TEST_OPERATIONS_WITHDRAW" }, scope);
  const stock = await setting(source, { _id: stockId }, scope);
  return {
    payment, withdraw, stock,
    view: {
      lowStockThreshold: Number.isInteger(stock?.value) && stock.value >= 0 ? stock.value : 5,
      qrCodeImage: typeof payment?.value?.qrCodeImage === "string" ? payment.value.qrCodeImage : "",
      instructions: typeof payment?.value?.instructions === "string" ? payment.value.instructions : "",
      paymentEnabled: payment?.enabled === true,
      withdrawEnabled: withdraw?.enabled === true,
      canManageWithdraw: !formal || Boolean(withdraw),
      canManagePayment: !formal || Boolean(payment),
      minimumAmountFen: 10000
    }
  };
}

async function getV3OperationsSettings(db, formal) {
  const { view } = await read(db, formal);
  const [pc, wx] = await Promise.all(["adminUids", "adminOpenids"].map(async (key) => {
    const result = await db.collection(SETTINGS).where({ key }).limit(1).get();
    const value = result.data[0]?.value;
    return Array.isArray(value) ? new Set(value.filter((id) => typeof id === "string" && id.trim())).size : 0;
  }));
  return { ...view, formal, pcAdminCount: pc, miniProgramAdminCount: wx };
}

async function saveV3OperationsSettings(db, formal, input, identity) {
  const fields = ["lowStockThreshold", "qrCodeImage", "instructions", "withdrawEnabled"];
  const { changes, expected } = input;
  const keys = Object.keys(changes || {});
  if (!keys.length || keys.some((key) => !fields.includes(key) || !Object.hasOwn(expected || {}, key))) {
    reject("INVALID_REQUEST", "缺少有效的设置或原始值");
  }
  for (const key of keys) {
    const value = changes[key];
    if (key === "lowStockThreshold" && (!Number.isSafeInteger(value) || value < 0 || value > 100000)
      || key === "withdrawEnabled" && typeof value !== "boolean"
      || key === "instructions" && (typeof value !== "string" || value.length > 300)
      || key === "qrCodeImage" && (typeof value !== "string" || value.length > 300)) {
      reject("INVALID_REQUEST", "设置值无效");
    }
  }
  const id = identity.uid || identity.openId;
  if (!id) reject("ADMIN_FORBIDDEN", "无法确认管理员身份");
  const operator = createHash("sha256").update((identity.uid ? "uid:" : "openid:") + id).digest("hex").slice(0, 12);
  const scope = scopeFor(formal);
  await runTransactionWithRetry(db, async (tx) => {
    const { view, stock, payment, withdraw } = await read(tx, formal);
    const changed = keys.filter((key) => changes[key] !== view[key]);
    if (keys.some((key) => view[key] !== expected[key] && view[key] !== changes[key])) {
      reject("SETTINGS_CHANGED", "设置已被其他管理员修改，请刷新后重试");
    }
    if (!changed.length) return;
    const next = { ...view, ...changes };
    const updateStock = changed.includes("lowStockThreshold");
    const updatePayment = changed.some((key) => key === "qrCodeImage" || key === "instructions");
    const updateWithdraw = changed.includes("withdrawEnabled");
    if (updatePayment) {
      const file = next.qrCodeImage;
      const sameEnvironment = formal ? formalCloudFile(file) : file.startsWith(`cloud://${TEST_ENV_ID}.`);
      const storagePath = sameEnvironment ? file.slice("cloud://".length).split("/").slice(1).join("/") : "";
      const newQrValid = /^payment-qrs\/\d+_[a-z0-9]+\.(?:jpg|png)$/.test(storagePath);
      if (!view.canManagePayment || (formal && !sameEnvironment)
        || (file !== view.qrCodeImage && !newQrValid)) {
        reject("INVALID_PAYMENT_QR", "请选择通过当前后台上传的收款二维码");
      }
    }
    if (updateWithdraw && !view.canManageWithdraw) reject("WITHDRAW_CONFIG_UNAVAILABLE", "正式提现配置尚未初始化");
    const writer = tx.collection(SETTINGS);
    const at = db.serverDate();
    if (updateStock) {
      const value = next.lowStockThreshold;
      if (stock) await writer.doc(stock._id).update({ data: { value, updatedAt: at } });
      else await writer.add({ data: { ...scope, _id: stockId, value, createdAt: at, updatedAt: at } });
    }
    if (updatePayment) {
      const value = { ...payment?.value, qrCodeImage: next.qrCodeImage, instructions: next.instructions };
      if (payment) await writer.doc(payment._id).update({ data: { value: db.command.set(value), updatedAt: at } });
      else await writer.add({ data: { ...scope, _id: "V3_TEST_OPERATIONS_PAYMENT", key: "v3TestOperationsPayment", value, createdAt: at } });
    }
    if (updateWithdraw) {
      const enabled = next.withdrawEnabled;
      if (withdraw) await writer.doc(withdraw._id).update({ data: { enabled, updatedAt: at } });
      else await writer.add({ data: { ...scope, _id: "V3_TEST_OPERATIONS_WITHDRAW", enabled, createdAt: at } });
    }
    const auditValue = (source) => Object.fromEntries(changed.map((key) => [key, key === "qrCodeImage"
      ? (source[key] ? createHash("sha256").update(source[key]).digest("hex").slice(0, 12) : "") : source[key]]));
    await tx.collection(AUDIT).add({ data: { ...scope, action: "V3_UPDATE_OPERATIONS_SETTINGS", targetType: "V3_SETTINGS",
      operatorIdMasked: operator, before: auditValue(view), after: auditValue(next), createdAt: at } });
  }, { step: "v3-admin-operations-settings" });
  return getV3OperationsSettings(db, formal);
}

async function listV3SettingsAudit(db, formal, page) {
  const query = db.collection(AUDIT).where({ ...scopeFor(formal), action: "V3_UPDATE_OPERATIONS_SETTINGS" });
  const [count, result] = await Promise.all([query.count(), query.orderBy("createdAt", "desc")
    .orderBy("_id", "desc").skip((page - 1) * 20).limit(20).get()]);
  return { formal, total: count.total, list: result.data.map(({ _id, operatorIdMasked, before, after, createdAt }) =>
    ({ _id, operatorIdMasked, before, after, createdAt })) };
}

module.exports = { getV3StockThreshold, getV3OperationsSettings, saveV3OperationsSettings, listV3SettingsAudit };
