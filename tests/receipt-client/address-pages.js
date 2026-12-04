const assert = require("assert"), Module = require("module");
const rows = Array.from({ length: 125 }, (_, i) => ({ _id: String(i).padStart(3, "0"), openid: "owner", createdAt: i, isDefault: false }));
rows.push({ _id: "other", openid: "other", createdAt: 0, isDefault: true });
const db = { collection() { let filter, skip = 0, limit = 20; const q = { where(v) { filter = v; return q; }, orderBy() { return q; }, skip(v) { skip = v; return q; }, limit(v) { limit = v; return q; }, async get() { return { data: rows.filter(x => x.openid === filter.openid).slice(skip, skip + limit) }; } }; return q; } };
const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: "owner" }) };
const original = Module.prototype.require; let api;
try { Module.prototype.require = function(name) { return name === "wx-server-sdk" ? cloud : original.apply(this, arguments); }; api = require("../../cloudfunctions/addressApi/index"); } finally { Module.prototype.require = original; }
(async () => { const result = await api.main({ action: "list" }, { namespace: "zhenyan-test-d2grtc0azb3718b06" }); assert.strictEqual(result.success, true); assert.strictEqual(result.data.list.length, 125); assert.ok(result.data.list.every(row => row.openid === "owner")); console.log("Address list loads all owned pages"); })().catch(e => { console.error(e); process.exitCode = 1; });