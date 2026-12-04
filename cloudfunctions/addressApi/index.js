const { isTestRuntime } = require("./_shared/test-runtime");
const { isFormalOrderRuntime } = require("./_shared/v3-formal-order-runtime");
const { createHash } = require("crypto");
const { runTransactionWithRetry } = require("./_shared/transaction-retry");
const cloud = require("wx-server-sdk");
const { resolveWechatOpenId } = require("./_shared/wechat-identity");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const ADDRESSES = "addresses";

function success(data) {
  return { success: true, data };
}

function failure(code, message) {
  return { success: false, code, message };
}

function createBusinessError(code, message) {
  const error = new Error(message);
  error.isBusinessError = true;
  error.code = code;
  return error;
}

function getParams(event) {
  return event.data && typeof event.data === "object"
    ? Object.assign({}, event, event.data)
    : event;
}

function getOpenid() {
  return resolveWechatOpenId(cloud, createBusinessError);
}

function getAddressId(value) {
  const addressId = String(value || "").trim();
  if (!addressId) {
    throw createBusinessError("INVALID_REQUEST", "地址参数无效");
  }
  return addressId;
}

function normalizeAddress(address) {
  if (!address || typeof address !== "object") {
    throw createBusinessError("INVALID_REQUEST", "地址信息无效");
  }
  const data = {
    receiverName: String(address.receiverName || "").trim(),
    phone: String(address.phone || "").trim(),
    province: String(address.province || "").trim(),
    city: String(address.city || "").trim(),
    district: String(address.district || "").trim(),
    detailAddress: String(address.detailAddress || "").trim(),
    postalCode: String(address.postalCode || "").trim().slice(0, 20)
  };
  const requiredFields = ["receiverName", "phone", "province", "city", "district", "detailAddress"];
  if (requiredFields.some((key) => !data[key])) {
    throw createBusinessError("INVALID_REQUEST", "请完整填写收货地址");
  }
  if (!/^[0-9+\-\s()]{6,20}$/.test(data.phone)) {
    throw createBusinessError("INVALID_REQUEST", "手机号格式不正确");
  }
  return data;
}

async function getOwnedAddress(openid, addressId, reader = db) {
  const result = await reader.collection(ADDRESSES)
    .where({ _id: addressId })
    .limit(1)
    .get();
  const address = result.data[0];
  if (!address) {
    throw createBusinessError("ADDRESS_NOT_FOUND", "收货地址不存在");
  }
  if (address.openid !== openid) {
    throw createBusinessError("ADDRESS_FORBIDDEN", "无权操作该收货地址");
  }
  return address;
}

async function listAddresses(openid) {
  const list = [];
  const pageSize = 100;
  for (;;) {
    const result = await db.collection(ADDRESSES).where({ openid })
      .orderBy("isDefault", "desc").orderBy("createdAt", "desc").orderBy("_id", "asc")
      .skip(list.length).limit(pageSize).get();
    if (!Array.isArray(result.data)) throw new Error("地址查询结果无效");
    list.push(...result.data);
    if (result.data.length < pageSize) return { list };
  }
}

async function createAddress(openid, params) {
  const address = normalizeAddress(params.address);
  const requestedDefault = params.address && params.address.isDefault === true;
  const requestId = params.clientRequestId;
  if (requestId !== undefined && (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(requestId))) {
    throw createBusinessError("INVALID_REQUEST", "地址请求标识无效");
  }
  const addressId = requestId === undefined ? "" : `ADDR:${createHash("sha256").update(JSON.stringify([openid, requestId])).digest("hex")}`;
  const fingerprint = addressId ? createHash("sha256").update(JSON.stringify([address, requestedDefault])).digest("hex") : "";
  const findExisting = async (collection) => {
    const result = await collection.where({ _id: addressId }).limit(1).get();
    const existing = result.data[0];
    if (!existing) return null;
    if (existing.openid !== openid || existing.createFingerprint !== fingerprint) {
      throw createBusinessError("ADDRESS_REQUEST_CONFLICT", "本次请求与已保存地址不一致，请先到地址列表核对");
    }
    return { address: existing };
  };
  const execute = async () => runTransactionWithRetry(db, async (transaction) => {
    if (addressId) {
      const existing = await findExisting(transaction.collection(ADDRESSES));
      if (existing) return existing;
    }
    const existingResult = await transaction.collection(ADDRESSES).where({ openid }).limit(1).get();
    const isDefault = requestedDefault || !existingResult.data.length;
    if (isDefault) {
      await transaction.collection(ADDRESSES).where({ openid }).update({
        data: { isDefault: false, updatedAt: db.serverDate() }
      });
    }
    const data = Object.assign({}, address, {
      openid,
      isDefault,
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    });
    if (addressId) Object.assign(data, { _id: addressId, createFingerprint: fingerprint });
    const result = await transaction.collection(ADDRESSES).add({ data });
    return { address: Object.assign({ _id: result._id }, data) };
  }, { step: "address-create" });
  let transactionResult;
  try { transactionResult = await execute(); }
  catch (error) {
    if (!addressId || !/duplicate|E11000/i.test(String(error && (error.message || error.errMsg) || ""))) throw error;
    const existing = await findExisting(db.collection(ADDRESSES));
    if (!existing) throw error;
    return existing;
  }
  return transactionResult.result || transactionResult;
}

async function updateAddress(openid, params) {
  const addressId = getAddressId(params.addressId);
  const rawUpdate = params.address && typeof params.address === "object" ? params.address : {};
  const transactionResult = await runTransactionWithRetry(db, async (transaction) => {
    const existing = await getOwnedAddress(openid, addressId, transaction);
    const merged = normalizeAddress(Object.assign({}, existing, rawUpdate));
    const isDefault = Object.prototype.hasOwnProperty.call(rawUpdate, "isDefault")
      ? rawUpdate.isDefault === true
      : existing.isDefault === true;
    if (isDefault) {
      await transaction.collection(ADDRESSES).where({ openid }).update({
        data: { isDefault: false, updatedAt: db.serverDate() }
      });
    }
    await transaction.collection(ADDRESSES).doc(addressId).update({
      data: Object.assign({}, merged, { isDefault, updatedAt: db.serverDate() })
    });
    return { addressId };
  }, { step: "address-update" });
  return transactionResult.result || transactionResult;
}

async function removeAddress(openid, params) {
  const addressId = getAddressId(params.addressId);
  await getOwnedAddress(openid, addressId);
  await db.collection(ADDRESSES).doc(addressId).remove();
  return { addressId };
}

async function setDefault(openid, params) {
  const addressId = getAddressId(params.addressId);
  const transactionResult = await runTransactionWithRetry(db, async (transaction) => {
    await getOwnedAddress(openid, addressId, transaction);
    await transaction.collection(ADDRESSES).where({ openid }).update({
      data: { isDefault: false, updatedAt: db.serverDate() }
    });
    await transaction.collection(ADDRESSES).doc(addressId).update({
      data: { isDefault: true, updatedAt: db.serverDate() }
    });
    return { addressId };
  }, { step: "address-set-default" });
  return transactionResult.result || transactionResult;
}

exports.main = async (event = {}, context = {}) => {
  const test = isTestRuntime(process.env, context);
  const formal = isFormalOrderRuntime(process.env, context);
  if (!test && !formal) return failure("TEST_ENVIRONMENT_REQUIRED", "当前环境未启用地址服务");
  try {
    const params = getParams(event);
    const openid = getOpenid();
    let data;
    switch (params.action) {
      case "list":
        data = await listAddresses(openid);
        break;
      case "get":
        data = { address: await getOwnedAddress(openid, getAddressId(params.addressId)) };
        break;
      case "create":
        data = await createAddress(openid, params);
        break;
      case "update":
        data = await updateAddress(openid, params);
        break;
      case "remove":
        data = await removeAddress(openid, params);
        break;
      case "setDefault":
        data = await setDefault(openid, params);
        break;
      default:
        return failure("INVALID_REQUEST", "不支持的请求类型");
    }
    return success(data);
  } catch (error) {
    if (error.isBusinessError) {
      return failure(error.code, error.message);
    }
    console.error("addressApi failed", error);
    return failure("INTERNAL_ERROR", "地址服务暂不可用，请稍后重试");
  }
};
