const assert = require("assert");
const fs = require("fs");
const Module = require("module");
let page, rejectSave, submitted, requestId;
const service = { createAddress(address, id) { submitted = address; requestId = id; return new Promise((resolve, reject) => { rejectSave = reject; }); } };
global.Page = (definition) => { page = definition; };
global.wx = { showToast() {}, navigateBack() {} };
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) { return name === "../../services/address" ? service : originalRequire.apply(this, arguments); };
  require("../../miniprogram/pages/address-edit/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (changes) {
  for (const [key, value] of Object.entries(changes)) {
    if (key.startsWith("form.")) this.data.form[key.slice(5)] = value;
    else this.data[key] = value;
  }
};
async function main() {
  page.onLoad({});
  page.data.form = { receiverName: "原收货人", province: "原省", city: "原市", district: "原区", isDefault: false };
  page.saveAddress();
  const originalId = requestId;
  assert.match(originalId, /^addr_[A-Za-z0-9_]+$/);
  assert.strictEqual(page.data.saving, true);
  page.bindInput({ currentTarget: { dataset: { field: "receiverName" } }, detail: { value: "新收货人" } });
  page.bindRegionChange({ detail: { value: ["新省", "新市", "新区"] } });
  page.bindDefaultChange({ detail: { value: true } });
  assert.strictEqual(page.data.form.receiverName, "原收货人");
  assert.strictEqual(page.data.form.province, "原省");
  assert.strictEqual(page.data.form.isDefault, false);
  page.data.form.receiverName = "外部变更";
  assert.strictEqual(submitted.receiverName, "原收货人");
  rejectSave(new Error("网络故障"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(page.data.saving, false);
  page.bindInput({ currentTarget: { dataset: { field: "receiverName" } }, detail: { value: "可重试编辑" } });
  assert.strictEqual(page.data.form.receiverName, "可重试编辑");
  page.saveAddress();
  assert.strictEqual(requestId, originalId);
  const markup = fs.readFileSync(require.resolve("../../miniprogram/pages/address-edit/index.wxml"), "utf8");
  for (const tag of markup.match(/<(?:input|textarea|picker|switch)\b[^>]*>/g)) assert.match(tag, /disabled="{{saving}}"/);
  console.log("Address form stays stable while saving and unlocks on failure");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
