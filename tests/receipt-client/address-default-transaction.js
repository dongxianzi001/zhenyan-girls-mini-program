const assert = require("assert");
const Module = require("module");
const base = { receiverName: "测试", phone: "12345678901", province: "省", city: "市", district: "区", detailAddress: "路" };
let rows = [], beforeTransaction;
function collection(data) {
  let filter = {};
  const matches = () => data.filter((row) => Object.entries(filter).every(([key, value]) => row[key] === value));
  const query = {
    where(value) { filter = value; return query; }, limit() { return query; },
    async get() { return { data: matches().slice(0, 1) }; },
    async update({ data: changes }) { matches().forEach((row) => Object.assign(row, changes)); },
    doc(id) { return { async update({ data: changes }) { const row = data.find((item) => item._id === id); if (row) Object.assign(row, changes); } }; }
  };
  return query;
}
const db = { serverDate: () => new Date(), collection: () => collection(rows), async runTransaction(callback) {
  if (beforeTransaction) { const hook = beforeTransaction; beforeTransaction = null; hook(); }
  const copy = structuredClone(rows); const result = await callback({ collection: () => collection(copy) }); rows = copy; return { result };
} };
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: "owner" }) };
let api; const original = Module.prototype.require;
try { Module.prototype.require = function (name) { return name === "wx-server-sdk" ? cloud : original.apply(this, arguments); }; api = require("../../cloudfunctions/addressApi/index"); }
finally { Module.prototype.require = original; }
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
function seed() { rows = [{ ...base, _id: "current", openid: "owner", isDefault: true }, { ...base, _id: "target", openid: "owner", isDefault: false }, { ...base, _id: "other", openid: "other", isDefault: true }]; }
async function main() {
  for (const action of ["setDefault", "update"]) {
    seed(); beforeTransaction = () => { rows = rows.filter((row) => row._id !== "target"); };
    const result = await api.main({ action, addressId: "target", address: { isDefault: true } }, ctx);
    assert.strictEqual(result.code, "ADDRESS_NOT_FOUND"); assert.strictEqual(rows.find((row) => row._id === "current").isDefault, true);
    seed(); const forbidden = await api.main({ action, addressId: "other", address: { isDefault: true } }, ctx);
    assert.strictEqual(forbidden.code, "ADDRESS_FORBIDDEN"); assert.strictEqual(rows.find((row) => row._id === "current").isDefault, true);
    const success = await api.main({ action, addressId: "target", address: { isDefault: true } }, ctx);
    assert.strictEqual(success.success, true); assert.strictEqual(rows.find((row) => row._id === "target").isDefault, true);
    assert.strictEqual(rows.find((row) => row._id === "current").isDefault, false); assert.strictEqual(rows.find((row) => row._id === "other").isDefault, true);
  }
  seed(); beforeTransaction = () => { rows.find((row) => row._id === "target").detailAddress = "新地址"; };
  assert.strictEqual((await api.main({ action: "update", addressId: "target", address: { receiverName: "更新姓名" } }, ctx)).success, true);
  assert.strictEqual(rows.find((row) => row._id === "target").detailAddress, "新地址");
  seed();
  beforeTransaction = () => {
    rows.find((row) => row._id === "target").detailAddress = "冲突后的地址";
    throw Object.assign(new Error("[ResourceUnavailable.TransactionConflict] conflict"), { code: "DATABASE_TRANSACTION_CONFLICT" });
  };
  const retried = await api.main({ action: "update", addressId: "target", address: { receiverName: "重试姓名" } }, ctx);
  assert.strictEqual(retried.success, true);
  assert.strictEqual(rows.find((row) => row._id === "target").detailAddress, "冲突后的地址");
  assert.strictEqual(rows.find((row) => row._id === "target").receiverName, "重试姓名");
  console.log("Address default changes verify ownership inside the transaction");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
