const SELECTED_ADDRESS_KEY = "BEAUTY_SELECTED_ADDRESS_V1";
const cloud = require("../utils/cloud");
const userService = require("./user");

function callAddressApi(action, data) {
  return userService.ensureCurrentUserReady().then(() => cloud.callFunction({
    name: "addressApi",
    data: Object.assign({ action }, data || {})
  })).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(result.message || "地址服务暂不可用");
      error.code = result.code || "INTERNAL_ERROR";
      throw error;
    }
    return result.data;
  });
}

function getAddresses() {
  return callAddressApi("list");
}

function getAddress(id) {
  return callAddressApi("get", { addressId: id });
}

function createAddress(data, clientRequestId) {
  return callAddressApi("create", { address: data || {}, clientRequestId });
}

function updateAddress(id, data) {
  return callAddressApi("update", { addressId: id, address: data || {} });
}

function deleteAddress(id) {
  return callAddressApi("remove", { addressId: id }).then((result) => {
    if (getSelectedAddressId() === String(id || "").trim()) clearSelectedAddress();
    return result;
  });
}

function setDefaultAddress(id) {
  return callAddressApi("setDefault", { addressId: id });
}

function setSelectedAddressId(addressId) {
  wx.setStorageSync(SELECTED_ADDRESS_KEY, { addressId: String(addressId || "").trim() });
}

function getSelectedAddressId() {
  try {
    const value = wx.getStorageSync(SELECTED_ADDRESS_KEY);
    return value && typeof value === "object" ? String(value.addressId || "").trim() : "";
  } catch (error) {
    return "";
  }
}

function clearSelectedAddress() {
  try {
    wx.removeStorageSync(SELECTED_ADDRESS_KEY);
  } catch (error) {
    // Cleanup should not block the order flow.
  }
}

module.exports = {
  SELECTED_ADDRESS_KEY,
  getAddresses,
  getAddress,
  createAddress,
  updateAddress,
  deleteAddress,
  setDefaultAddress,
  setSelectedAddressId,
  getSelectedAddressId,
  clearSelectedAddress
};
