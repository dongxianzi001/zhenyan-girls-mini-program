const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const ROOT = path.resolve(__dirname, "..", "..");
const API_PATH = path.join(ROOT, "cloudfunctions", "adminSettingsApi", "index.js");
const IDENTITY_PATH = path.join(ROOT, "cloudfunctions", "adminSettingsApi", "adminIdentity.js");

function clone(value) {
  return value && typeof value === "object" ? JSON.parse(JSON.stringify(value)) : value;
}

function matches(row, query) {
  return Object.keys(query || {}).every((key) => {
    const expected = query[key];
    return expected && expected.__in ? expected.__in.includes(row[key]) : row[key] === expected;
  });
}

class Query {
  constructor(db, name, query) { this.db = db; this.name = name; this.query = query || {}; this.take = null; }
  where(query) { return new Query(this.db, this.name, query); }
  limit(value) { this.take = value; return this; }
  rows() {
    const rows = this.db.state[this.name] || [];
    const matched = rows.filter((row) => matches(row, this.query));
    return this.take === null ? matched : matched.slice(0, this.take);
  }
  async get() { return { data: clone(this.rows()) }; }
  async update({ data }) {
    if (this.db.failKey && this.rows().some((row) => row.key === this.db.failKey)) throw new Error("injected update failure");
    let updated = 0;
    (this.db.state[this.name] || []).forEach((row, index) => {
      if (matches(row, this.query)) {
        this.db.state[this.name][index] = Object.assign({}, row, clone(data));
        this.db.writes.push({ type: "update", key: row.key });
        updated += 1;
      }
    });
    return { stats: { updated } };
  }
}

class Collection extends Query {
  constructor(db, name) { super(db, name, {}); }
  doc(id) { return new Query(this.db, this.name, { _id: id }); }
  async add({ data }) {
    const rows = this.db.state[this.name] || (this.db.state[this.name] = []);
    const record = Object.assign({ _id: `${this.name}_${rows.length + 1}` }, clone(data));
    rows.push(record);
    this.db.writes.push({ type: "add", key: record.key });
    return { _id: record._id };
  }
}

class MemoryDb {
  constructor(settings) {
    this.state = { systemSettings: clone(settings) };
    this.writes = [];
    this.command = { in: (values) => ({ __in: values }) };
  }
  collection(name) { return new Collection(this, name); }
  async runTransaction(callback) {
    const transaction = new MemoryDb(this.state.systemSettings);
    transaction.failKey = this.failKey;
    const result = await callback(transaction);
    this.state = transaction.state;
    this.writes.push(...transaction.writes);
    return result;
  }
  serverDate() { return new Date("2026-09-11T00:00:00.000Z"); }
  setting(key) { return clone(this.state.systemSettings.find((item) => item.key === key)); }
}

function baseSettings(overrides) {
  const values = Object.assign({
    lowStockThreshold: 5,
    thirdPartyPayment: { qrCodeImage: "cloud://test/payment.png", instructions: "scan and pay" },
    withdrawRules: { enabled: true, minimumAmountFen: 10000, maximumAmountFen: 0 },
    rewardRules: { v21EffectiveAt: "" }
  }, overrides || {});
  return [
    { _id: "admin_uids", key: "adminUids", value: ["settings_admin"] },
    { _id: "admin_openids", key: "adminOpenids", value: [] },
    ...Object.keys(values).map((key) => ({ _id: `setting_${key}`, key, value: values[key] }))
  ];
}

function loadApi(db) {
  delete require.cache[require.resolve(API_PATH)];
  delete require.cache[require.resolve(IDENTITY_PATH)];
  const cloud = { DYNAMIC_CURRENT_ENV: "test", init() {}, database() { return db; } };
  const tcb = { SYMBOL_DEFAULT_ENV: "test", init() { return { auth() { return { getUserInfo() { return { uid: "settings_admin" }; } }; } }; } };
  const originalRequire = Module.prototype.require;
  Module.prototype.require = function patchedRequire(request) {
    if (request === "wx-server-sdk") return cloud;
    if (request === "@cloudbase/node-sdk") return tcb;
    return originalRequire.apply(this, arguments);
  };
  try { return require(API_PATH); }
  finally { Module.prototype.require = originalRequire; }
}

function payload(v21EffectiveAt) {
  return {
    action: "updateOperationalSettings",
    settings: {
      lowStockThreshold: 8,
      thirdPartyPayment: { qrCodeImage: " cloud://test/new-payment.png ", instructions: " updated instructions " },
      withdrawRules: { enabled: true, minimumAmountFen: 20000, maximumAmountFen: 50000 },
      rewardRules: { v21EffectiveAt }
    }
  };
}

const cases = [];
function test(name, run) { cases.push({ name, run }); }

test("V3 operational save leaves historical and unrelated settings untouched", async () => {
  const db = new MemoryDb(baseSettings());
  const before = clone(db.state.systemSettings);
  const result = await loadApi(db).main({ action: "updateV3OperationalSettings", settings: { lowStockThreshold: 8 }, expected: { lowStockThreshold: 5 } });
  assert.equal(result.success, true);
  assert.deepStrictEqual(db.writes.map((write) => write.key), ["lowStockThreshold"]);
  for (const key of ["thirdPartyPayment", "withdrawRules", "rewardRules"]) {
    assert.deepStrictEqual(db.setting(key), before.find((row) => row.key === key));
  }
  const rejected = await loadApi(db).main({ action: "updateV3OperationalSettings", settings: { rewardRules: { v21EffectiveAt: "" } } });
  assert.equal(rejected.code, "INVALID_REQUEST");
  assert.equal(db.writes.length, 1);
});

test("V3 operational save rolls back all fields if an update fails", async () => {
  const db = new MemoryDb(baseSettings());
  const before = clone(db.state.systemSettings);
  db.failKey = "thirdPartyPayment";
  const result = await loadApi(db).main({ action: "updateV3OperationalSettings", settings: {
    lowStockThreshold: 8, thirdPartyPayment: { qrCodeImage: "cloud://test/new.png", instructions: "new" }
  }, expected: { lowStockThreshold: 5, thirdPartyPayment: { qrCodeImage: "cloud://test/payment.png", instructions: "scan and pay" } } });
  assert.equal(result.success, false);
  assert.deepStrictEqual(db.state.systemSettings, before);
  assert.equal(db.writes.length, 0);
});

test("V3 operational save rejects stale settings without writing", async () => {
  const db = new MemoryDb(baseSettings({ lowStockThreshold: 9 }));
  const result = await loadApi(db).main({ action: "updateV3OperationalSettings", settings: { lowStockThreshold: 8 }, expected: { lowStockThreshold: 5 } });
  assert.equal(result.code, "SETTINGS_CHANGED");
  assert.equal(db.setting("lowStockThreshold").value, 9);
  assert.equal(db.writes.length, 0);
  const ok = await loadApi(db).main({ action: "updateV3OperationalSettings", settings: { lowStockThreshold: 8 }, expected: { lowStockThreshold: 9 } });
  assert.equal(ok.success, true);
});

test("operational settings save no longer requires allowDevPaymentSimulation", async () => {
  const db = new MemoryDb(baseSettings());
  const result = await loadApi(db).main(payload(""));
  assert.equal(result.success, true);
  assert.ok(!db.writes.some((write) => write.key === "allowDevPaymentSimulation"));
});

test("empty V2.1 effective time remains disabled", async () => {
  const db = new MemoryDb(baseSettings());
  const result = await loadApi(db).main(payload(""));
  assert.equal(result.data.rewardRules.v21EffectiveAt, "");
  assert.equal(db.setting("rewardRules").value.v21EffectiveAt, "");
});

test("explicit Shanghai timestamp is preserved during save", async () => {
  const value = "2026-09-20T00:00:00+08:00";
  const db = new MemoryDb(baseSettings());
  const result = await loadApi(db).main(payload(value));
  assert.equal(result.data.rewardRules.v21EffectiveAt, value);
  assert.equal(db.setting("rewardRules").value.v21EffectiveAt, value);
});

test("UTC Z timestamp remains rejected for settings persistence", async () => {
  const db = new MemoryDb(baseSettings());
  const result = await loadApi(db).main(payload("2026-09-19T16:00:00.000Z"));
  assert.equal(result.code, "INVALID_REWARD_RULES");
  assert.equal(db.setting("rewardRules").value.v21EffectiveAt, "");
});

test("timestamp without an explicit timezone remains rejected", async () => {
  const db = new MemoryDb(baseSettings());
  const result = await loadApi(db).main(payload("2026-09-20T00:00:00"));
  assert.equal(result.code, "INVALID_REWARD_RULES");
});

test("reading and saving an explicit Shanghai timestamp round-trips unchanged", async () => {
  const value = "2026-09-20T00:00:00+08:00";
  const db = new MemoryDb(baseSettings({ rewardRules: { v21EffectiveAt: value } }));
  const api = loadApi(db);
  const read = await api.main({ action: "getSettings" });
  assert.equal(read.data.rewardRules.v21EffectiveAt, value);
  const saved = await api.main({ action: "updateOperationalSettings", settings: {
    lowStockThreshold: read.data.lowStockThreshold,
    thirdPartyPayment: read.data.thirdPartyPayment,
    withdrawRules: read.data.withdrawRules,
    rewardRules: read.data.rewardRules
  } });
  assert.equal(saved.success, true);
  assert.equal(db.setting("rewardRules").value.v21EffectiveAt, value);
});

test("third-party payment settings save and read back normally", async () => {
  const db = new MemoryDb(baseSettings());
  const api = loadApi(db);
  const saved = await api.main(payload(""));
  const read = await api.main({ action: "getSettings" });
  assert.deepStrictEqual(saved.data.thirdPartyPayment, { qrCodeImage: "cloud://test/new-payment.png", instructions: "updated instructions" });
  assert.deepStrictEqual(read.data.thirdPartyPayment, saved.data.thirdPartyPayment);
});

test("a legacy allowDevPaymentSimulation value is read-only and never updated", async () => {
  const settings = baseSettings();
  settings.push({ _id: "legacy_dev_payment", key: "allowDevPaymentSimulation", value: false, updatedAt: "legacy" });
  const db = new MemoryDb(settings);
  const result = await loadApi(db).main(payload(""));
  assert.equal(result.success, true);
  assert.deepStrictEqual(db.setting("allowDevPaymentSimulation"), settings[settings.length - 1]);
  assert.ok(!db.writes.some((write) => write.key === "allowDevPaymentSimulation"));
});

test("Admin Web uses the V3 field-limited settings action", () => {
  const page = fs.readFileSync(path.join(ROOT, "admin-web", "src", "views", "SettingsPage.vue"), "utf8");
  const service = fs.readFileSync(path.join(ROOT, "admin-web", "src", "services", "settings.js"), "utf8");
  assert.match(service, /updateV3OperationalSettings/);
  assert.match(page, /saveOperationalSettings\(changes, expected\)/);
  assert.doesNotMatch(page, /saveOperationalSettings\(\{[^\n]*withdrawRules/);
});

(async () => {
  let passed = 0;
  for (const item of cases) {
    try { await item.run(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`); }
  }
  console.log(`Admin settings tests: ${passed}/${cases.length} passed`);
  if (passed !== cases.length) process.exitCode = 1;
})();
