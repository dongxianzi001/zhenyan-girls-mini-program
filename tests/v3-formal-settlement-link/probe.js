const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const collectionName = "v3DbFlowTest_c00e3f59fdd1";
const context = { namespace: "zhenyan-test-d2grtc0azb3718b06" };
const authorizedUserId = "unit-test-authorized-user";
const openid = "unit-test-openid";
let caller = openid;
let records = new Map();
let accesses = 0;
let writes = 0;

function collection(state, name) {
  accesses++;
  if (name === "users") {
    return { where: (query) => ({ limit: () => ({ get: async () => ({
      data: query.openid === openid ? [{ _id: authorizedUserId }] : []
    }) }) }) };
  }
  assert.equal(name, collectionName);
  return {
    where: (query) => ({ limit: () => ({ get: async () => {
      const row = state.get(query._id);
      return { data: row && row.probe === query.probe ? [structuredClone(row)] : [] };
    } }) }),
    async add({ data }) {
      assert.match(data._id, /^zwp_[a-f0-9]{40}$/);
      assert.equal(data.probe, "formal_withdraw_probe_20261119_r1");
      assert.equal(state.has(data._id), false);
      state.set(data._id, structuredClone(data));
      writes++;
    },
    doc(id) { return { async update({ data }) {
      const row = state.get(id);
      assert.ok(row);
      for (const [field, value] of Object.entries(data)) {
        assert.match(field, /^record\.[A-Za-z][A-Za-z0-9]*$/);
        row.record[field.slice("record.".length)] = structuredClone(value);
      }
      writes++;
      return { stats: { updated: 1 } };
    } }; }
  };
}

const db = {
  serverDate: () => new Date("2026-11-18T01:00:00Z"),
  collection: (name) => collection(records, name),
  async runTransaction(callback) {
    const copy = structuredClone(records);
    const result = await callback({ collection: (name) => collection(copy, name) });
    records = copy;
    return { result };
  }
};
const original = Module.prototype.require;
let probe;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db, getWXContext: () => ({ OPENID: caller }) };
    if (!process.env.V3_LOCAL_PROBE_ENTRY && name.startsWith("./_shared/")) {
      return original.call(this, path.resolve(__dirname, "../../cloudfunctions/shared", name.slice("./_shared/".length)));
    }
    return original.apply(this, arguments);
  };
  probe = require(process.env.V3_LOCAL_PROBE_ENTRY || "./cloud-transaction-probe").main;
} finally {
  Module.prototype.require = original;
}

async function main() {
  process.env.V3_FORMAL_PROBE_USER_ID = authorizedUserId;
  delete process.env.V3_FORMAL_PROBE_ENABLED;
  assert.equal((await probe({}, context)).code, "PROBE_DISABLED");
  assert.equal(accesses, 0);
  process.env.V3_FORMAL_PROBE_ENABLED = "enabled";
  assert.equal((await probe({ namespace: context.namespace }, { namespace: "invalid" })).code, "TEST_ONLY");
  assert.equal(accesses, 0);
  caller = "other-openid";
  assert.equal((await probe({ openid }, context)).code, "PROBE_DENIED");
  assert.equal(writes, 0);
  caller = openid;
  const expected = { success: true, data: { directFen: 18000, paidFen: 10000, availableFen: 8000, frozenFen: 0, rollbackStatus: "VERIFIED" } };
  assert.deepEqual(await probe({}, context), expected);
  assert.equal(records.size, 11);
  const after = structuredClone(records);
  const writeCount = writes;
  assert.deepEqual(await probe({}, context), { ...expected, data: { ...expected.data, rollbackStatus: "ALREADY_PROCESSED" } });
  assert.equal(writes, writeCount);
  assert.deepEqual(records, after);
  console.log("Formal TEST probe passed local identity, collection isolation, payment and no-write replay checks");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
