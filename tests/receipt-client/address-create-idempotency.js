const assert = require("assert");
const Module = require("module");
let rows = [], owner = "owner", loseResponse = false;
const collection = (data) => {
  let filter = {};
  const matching = () => data.filter((row) => Object.entries(filter).every(([key, value]) => row[key] === value));
  const query = {
    where(value) { filter = value; return query; }, limit() { return query; },
    async get() { return { data: matching().slice(0, 1) }; },
    async update({ data: changes }) { matching().forEach((row) => Object.assign(row, changes)); },
    async add({ data: row }) {
      const id = row._id || `legacy-${data.length}`;
      if (data.some((existing) => existing._id === id)) throw new Error("duplicate key");
      data.push({ ...row, _id: id }); return { _id: id };
    }
  };
  return query;
};
const db = { serverDate: () => new Date("2026-11-01T00:00:00Z"), collection: () => collection(rows),
  async runTransaction(callback) { const copy = structuredClone(rows); const result = await callback({ collection: () => collection(copy) }); rows = copy;
    if (loseResponse) { loseResponse = false; throw new Error("response lost"); } return { result }; } };
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: owner }) };
let api; const original = Module.prototype.require;
try { Module.prototype.require = function (name) { return name === "wx-server-sdk" ? cloud : original.apply(this, arguments); }; api = require("../../cloudfunctions/addressApi/index"); }
finally { Module.prototype.require = original; }
const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const address = { receiverName: "测试", phone: "12345678901", province: "省", city: "市", district: "区", detailAddress: "路", isDefault: true };
const event = { action: "create", address, clientRequestId: "address_test_001" };
async function main() {
  loseResponse = true;
  assert.strictEqual((await api.main(event, ctx)).code, "INTERNAL_ERROR");
  assert.strictEqual(rows.length, 1);
  const firstId = rows[0]._id;
  const retry = await api.main(event, ctx);
  assert.strictEqual(retry.success, true); assert.strictEqual(retry.data.address._id, firstId); assert.strictEqual(rows.length, 1);
  const mismatch = await api.main({ ...event, address: { ...address, detailAddress: "另一条路" } }, ctx);
  assert.strictEqual(mismatch.code, "ADDRESS_REQUEST_CONFLICT"); assert.strictEqual(rows.length, 1);
  owner = "other";
  const other = await api.main(event, ctx);
  assert.strictEqual(other.success, true); assert.notStrictEqual(other.data.address._id, firstId); assert.strictEqual(rows.length, 2);
  const legacy = await api.main({ action: "create", address }, ctx);
  assert.strictEqual(legacy.success, true); assert.strictEqual(rows.length, 3);
  assert.strictEqual((await api.main(event, { namespace: "other" })).code, "TEST_ENVIRONMENT_REQUIRED");
  const formalEnv = "cloud1-d0gg4j781065160fc";
  const formalCtx = { namespace: formalEnv };
  const savedEnv = process.env.TCB_ENV, savedRelease = process.env.V3_FORMAL_ORDER_RELEASE;
  try {
    process.env.TCB_ENV = formalEnv;
    delete process.env.V3_FORMAL_ORDER_RELEASE;
    assert.strictEqual((await api.main({ ...event, formal: true }, formalCtx)).code, "TEST_ENVIRONMENT_REQUIRED");
    process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
    const created = await api.main({ ...event, clientRequestId: "formal-address-fixture" }, formalCtx);
    assert.strictEqual(created.success, true);
    assert.strictEqual((await api.main({ action: "get", addressId: created.data.address._id }, formalCtx)).success, true);
    owner = "another-user";
    assert.strictEqual((await api.main({ action: "get", addressId: created.data.address._id, openid: "other" }, formalCtx)).code, "ADDRESS_FORBIDDEN");
  } finally {
    if (savedEnv === undefined) delete process.env.TCB_ENV; else process.env.TCB_ENV = savedEnv;
    if (savedRelease === undefined) delete process.env.V3_FORMAL_ORDER_RELEASE; else process.env.V3_FORMAL_ORDER_RELEASE = savedRelease;
  }
  console.log("Address create retries are idempotent per WeChat identity");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
