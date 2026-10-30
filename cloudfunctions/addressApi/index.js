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

async function getOwnedAddress(openid, addressId) {
  const result = await db.collection(ADDRESSES)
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
  const result = await db.collection(ADDRESSES)
    .where({ openid })
    .orderBy("isDefault", "desc")
    .orderBy("createdAt", "desc")
    .get();
  return { list: result.data };
}

async function createAddress(openid, params) {
  const address = normalizeAddress(params.address);
  const requestedDefault = params.address && params.address.isDefault === true;
  const transactionResult = await db.runTransaction(async (transaction) => {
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
    const result = await transaction.collection(ADDRESSES).add({ data });
    return { address: Object.assign({ _id: result._id }, data) };
  });
  return transactionResult.result || transactionResult;
}

async function updateAddress(openid, params) {
  const addressId = getAddressId(params.addressId);
  const existing = await getOwnedAddress(openid, addressId);
  const rawUpdate = params.address && typeof params.address === "object" ? params.address : {};
  const merged = normalizeAddress(Object.assign({}, existing, rawUpdate));
  const isDefault = Object.prototype.hasOwnProperty.call(rawUpdate, "isDefault")
    ? rawUpdate.isDefault === true
    : existing.isDefault === true;

  if (isDefault) {
    const transactionResult = await db.runTransaction(async (transaction) => {
      await transaction.collection(ADDRESSES).where({ openid }).update({
        data: { isDefault: false, updatedAt: db.serverDate() }
      });
      await transaction.collection(ADDRESSES).doc(addressId).update({
        data: Object.assign({}, merged, { isDefault: true, updatedAt: db.serverDate() })
      });
      return { addressId };
    });
    return transactionResult.result || transactionResult;
  }

  await db.collection(ADDRESSES).doc(addressId).update({
    data: Object.assign({}, merged, { isDefault: false, updatedAt: db.serverDate() })
  });
  return { addressId };
}

async function removeAddress(openid, params) {
  const addressId = getAddressId(params.addressId);
  await getOwnedAddress(openid, addressId);
  await db.collection(ADDRESSES).doc(addressId).remove();
  return { addressId };
}

async function setDefault(openid, params) {
  const addressId = getAddressId(params.addressId);
  await getOwnedAddress(openid, addressId);
  const transactionResult = await db.runTransaction(async (transaction) => {
    await transaction.collection(ADDRESSES).where({ openid }).update({
      data: { isDefault: false, updatedAt: db.serverDate() }
    });
    await transaction.collection(ADDRESSES).doc(addressId).update({
      data: { isDefault: true, updatedAt: db.serverDate() }
    });
    return { addressId };
  });
  return transactionResult.result || transactionResult;
}

exports.main = async (event = {}) => {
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
