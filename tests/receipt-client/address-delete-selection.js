const assert = require("assert");
const Module = require("module");
let stored = { addressId: "A" }, succeed = false;
global.wx = { getStorageSync: () => stored, removeStorageSync: () => { stored = null; } };
const cloud = { callFunction: async () => ({ result: succeed ? { success: true, data: {} } : { success: false, message: "failed" } }) };
const user = { ensureCurrentUserReady: async () => ({}) };
const original = Module.prototype.require;
let service;
try { Module.prototype.require = function(name) { if (name === "../utils/cloud") return cloud; if (name === "./user") return user; return original.apply(this, arguments); }; service = require("../../miniprogram/services/address"); } finally { Module.prototype.require = original; }
(async () => {
  await assert.rejects(service.deleteAddress("A")); assert.strictEqual(stored.addressId, "A");
  succeed = true; await service.deleteAddress("B"); assert.strictEqual(stored.addressId, "A");
  await service.deleteAddress("A"); assert.strictEqual(stored, null);
  console.log("Deleted selected address is cleared only after success");
})().catch((error) => { console.error(error); process.exitCode = 1; });