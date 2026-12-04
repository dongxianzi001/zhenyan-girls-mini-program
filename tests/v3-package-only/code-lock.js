const assert = require("assert");
const Module = require("module");
const { OFFICIAL_PACKAGES } = require("../../cloudfunctions/shared/product-model");
let state = { products: [], v3ProductCodeControl: [{ _id: "V3_PRODUCT_CODE_LOCK", domain: "V3", revision: 0 }] }, version = 0;
const db = { command: { inc: (n) => ({ inc: n }) }, serverDate: () => new Date(),
  async runTransaction(fn) {
    const originalVersion = version, pending = structuredClone(state);
    const tx = { collection(name) { let filter = {};
      const query = { where(value) { filter = value; return query; }, limit() { return query; },
        async get() { return { data: pending[name].filter((row) => Object.entries(filter).every(([k,v]) => row[k] === v)) }; },
        async update({ data }) { const rows = pending[name].filter((row) => Object.entries(filter).every(([k,v]) => row[k] === v)); rows.forEach((row) => Object.assign(row, data)); return { stats: { updated: rows.length } }; } };
      return Object.assign(query, { doc(id) { return { async update({ data }) { const row = pending[name].find((x) => x._id === id); if (name === 'v3ProductCodeControl') row.revision++; else Object.assign(row, data); } }; },
        async add({ data }) { const id = `p${originalVersion}`; pending[name].push({ ...data, _id: id }); return { _id: id }; } });
    } };
    const result = await fn(tx);
    await new Promise((resolve) => setImmediate(resolve));
    if (version !== originalVersion) throw Object.assign(new Error("TransactionConflict"), { code: "DATABASE_TRANSACTION_CONFLICT" });
    state = pending; version++; return { result };
  }
};
const original = Module.prototype.require; let api;
try { Module.prototype.require = function (name) {
  if (name === "wx-server-sdk") return { init() {}, database: () => db };
  if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: true, identity: { uid: "admin" } }) };
  return original.apply(this, arguments);
}; api = require("../../cloudfunctions/adminProductApi/index.js"); } finally { Module.prototype.require = original; }
async function main() {
  const ctx = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
  const mask = OFFICIAL_PACKAGES.find((p) => p.packageCode === "MASK");
  const request = { action: "createProduct", product: { ...mask, stock: 1 } };
  const results = await Promise.all([api.main(request, ctx), api.main(request, ctx)]);
  assert.strictEqual(results.filter((r) => r.success).length, 1);
  assert.strictEqual(results.filter((r) => r.code === "PACKAGE_CODE_EXISTS").length, 1);
  assert.strictEqual(state.products.length, 1);
  const updated = await api.main({ action: "ensureOfficialPackages", initialStock: 1 }, ctx);
  assert.strictEqual(updated.success, true);
  assert.strictEqual(state.products.filter((p) => p.packageCode === "MASK").length, 1);
  const custom = { ...mask, _id: "custom", economicDomain: "V3", packageCode: "CUSTOM", stock: 1, priceFen: 100, enabled: false };
  state.products.push(custom);
  const race = await Promise.all([
    api.main({ action: "setProductEnabled", productId: custom._id, enabled: true }, ctx),
    api.main({ action: "updateProduct", productId: custom._id, product: { priceFen: 0 } }, ctx)
  ]);
  const final = state.products.find((p) => p._id === custom._id);
  assert(race.some((result) => result.success));
  assert(!(final.enabled && final.priceFen === 0), "concurrent enable and edit must not publish a zero-price product");
  assert(race.some((result) => result.code === "INVALID_SALE_PRICE"));
  Object.assign(final, { enabled: false, priceFen: 100 });
  const reverse = await Promise.all([
    api.main({ action: "updateProduct", productId: custom._id, product: { priceFen: 0 } }, ctx),
    api.main({ action: "setProductEnabled", productId: custom._id, enabled: true }, ctx)
  ]);
  const reverseFinal = state.products.find((p) => p._id === custom._id);
  assert(reverse.some((result) => result.success));
  assert(reverse.some((result) => result.code === "INVALID_SALE_PRICE"));
  assert(!(reverseFinal.enabled && reverseFinal.priceFen === 0));
  console.log("Concurrent package creation is serialized in transaction model");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
