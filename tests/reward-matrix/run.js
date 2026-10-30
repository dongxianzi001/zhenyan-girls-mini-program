const assert = require("assert");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const { recordRewardsIfEligible } = require(path.join(ROOT, "cloudfunctions", "shared", "reward-service"));
const { recordPerformanceIfNeeded } = require(path.join(ROOT, "cloudfunctions", "shared", "performance"));
const { settleRewardLedger } = require(path.join(ROOT, "cloudfunctions", "shared", "wallet-service"));
const { calculateQuarterSettlementPreview } = require(path.join(ROOT, "cloudfunctions", "shared", "quarter-settlement"));
const { PRODUCT_TYPE, normalizeCashRewardConfig, singlePerformanceConfig, singleRewardConfig, validatePackageCheckout } = require(path.join(ROOT, "cloudfunctions", "shared", "product-model"));

function clone(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") return Object.keys(value).reduce((result, key) => { result[key] = clone(value[key]); return result; }, {});
  return value;
}

function matches(row, query) {
  return Object.keys(query || {}).every((key) => row[key] === query[key]);
}

class Query {
  constructor(db, state, name, query) { this.db = db; this.state = state; this.name = name; this.query = query || {}; this.take = null; this.offset = 0; }
  where(query) { return new Query(this.db, this.state, this.name, Object.assign({}, this.query, query)); }
  limit(value) { this.take = value; return this; }
  skip(value) { this.offset = value; return this; }
  rows() { const rows = (this.state[this.name] || []).filter((row) => matches(row, this.query)); return rows.slice(this.offset, this.take === null ? undefined : this.offset + this.take); }
  async get() { return { data: clone(this.rows()) }; }
  async update({ data }) { let updated = 0; (this.state[this.name] || []).forEach((row, index, list) => { if (matches(row, this.query)) { list[index] = Object.assign({}, row, clone(data)); updated += 1; } }); return { stats: { updated } }; }
}

class Collection extends Query {
  constructor(db, state, name) { super(db, state, name, {}); }
  doc(id) {
    return {
      update: async ({ data }) => {
        const rows = this.state[this.name] || [];
        const index = rows.findIndex((row) => row._id === id);
        if (index < 0) throw new Error(`missing ${this.name}/${id}`);
        rows[index] = Object.assign({}, rows[index], clone(data));
        return { stats: { updated: 1 } };
      }
    };
  }
  async add({ data }) { const rows = this.state[this.name] || (this.state[this.name] = []); const _id = data._id || `${this.name}_${++this.db.nextId}`; rows.push(Object.assign({ _id }, clone(data))); return { _id }; }
}

class MemoryDb {
  constructor(seed) { this.state = clone(seed); this.nextId = 0; }
  collection(name) { return new Collection(this, this.state, name); }
  get command() { return { set: (value) => clone(value) }; }
  serverDate() { return new Date("2026-08-23T00:00:00.000Z"); }
  async runTransaction(callback) { const state = clone(this.state); const result = await callback({ collection: (name) => new Collection(this, state, name) }); this.state = state; return { result }; }
  rows(name) { return clone(this.state[name] || []); }
}

function user(id, referrerUserId) { return { _id: id, openid: `TEST_MATRIX_${id}`, referrerUserId: referrerUserId || "" }; }
function region(level, province, city, userId) { return { _id: level === "CITY" ? `CITY:${province}:${city}` : `PROVINCE:${province}`, regionLevel: level, provinceCode: province, cityCode: city || "", userId, status: "ACTIVE" }; }

function dbWith(seed) {
  return new MemoryDb(Object.assign({
    users: [], rewardLedgers: [], directRewardSequences: [], regionAgents: [], wallets: [], walletRecords: [],
    performanceRecords: [], agentProfiles: [], agentLevelRecords: [], quarterlyPerformance: [], systemSettings: []
  }, seed || {}));
}

function order(id, buyer, options) {
  const source = options || {};
  const packageOrder = source.kind === "PACKAGE";
  return {
    _id: id,
    orderNo: `TEST_MATRIX_${id}`,
    openid: buyer.openid,
    status: "RECEIVED",
    businessType: packageOrder ? "PACKAGE_ORDER" : "PRODUCT_ORDER",
    productType: packageOrder ? "PACKAGE" : "SINGLE",
    saleMode: source.kind === "SPECIAL" ? "package" : (packageOrder ? "plan" : "normal"),
    packageCode: packageOrder ? "PRINCIPAL" : "",
    payAmountFen: source.priceFen,
    goodsAmountFen: source.priceFen,
    receivedAt: new Date("2026-08-22T08:00:00.000Z"),
    rewardRuleVersion: packageOrder ? "V21_TEAM_UMBRELLA" : "",
    addressSnapshot: { province: "河北省", city: "唐山市" },
    rewardConfigSnapshot: packageOrder
      ? { directEligible: true, rewardBaseFen: source.priceFen, cityEligible: true, cityRegionRewardFen: 2000, provinceEligible: true, provinceRegionRewardFen: 5000 }
      : singleRewardConfig(),
    performanceConfigSnapshot: singlePerformanceConfig()
  };
}

function ledgers(db) { return db.rows("rewardLedgers"); }
function state(value) { return value ? "通过" : "不通过"; }

const matrix = {
  PACKAGE: { team: false, upgrade: false, direct: false, city: false, province: false },
  SPECIAL: { team: false, upgrade: false, direct: false, city: false, province: false },
  SINGLE: { team: false, upgrade: false, direct: false, city: false, province: false }
};
const cases = [];
function test(name, run) { cases.push({ name, run }); }

test("PACKAGE：产生直属、市代伞下、省代伞下、团队与晋级业绩，并能正确入钱包", async () => {
  const referrer = user("A"); const buyer = user("B", "A"); const city = user("CITY_A"); const province = user("PROVINCE_A");
  const db = dbWith({ users: [referrer, buyer, city, province], agentProfiles: [{ userId: "CITY_A", identityLevel: "CITY" }, { userId: "PROVINCE_A", identityLevel: "PROVINCE" }] });
  const value = order("PACKAGE", buyer, { kind: "PACKAGE", priceFen: 999900 });
  db.state.orders = [value];
  const performance = await recordPerformanceIfNeeded({ db, order: value });
  db.state.performanceRecords[0].ancestorUserIds = ["CITY_A", "PROVINCE_A"];
  const rewardResult = await recordRewardsIfEligible({ db, order: value });
  const types = ledgers(db).map((item) => item.rewardType).sort();
  const referrerProfile = db.rows("agentProfiles").find((item) => item.userId === "A");
  matrix.PACKAGE.team = performance.notEligible !== true && performance.alreadyExists !== true;
  matrix.PACKAGE.upgrade = Boolean(referrerProfile && referrerProfile.cumulativeDownlinePerformanceFen === 999900 && referrerProfile.cumulativeDirectValidOrderCount === 1);
  matrix.PACKAGE.direct = types.includes("DIRECT_REWARD");
  matrix.PACKAGE.city = types.includes("CITY_UMBRELLA_REWARD");
  matrix.PACKAGE.province = types.includes("PROVINCE_UMBRELLA_REWARD");
  assert.deepStrictEqual(types, ["CITY_UMBRELLA_REWARD", "DIRECT_REWARD", "PROVINCE_UMBRELLA_REWARD"]);
  assert.strictEqual(rewardResult.created.length, 3);
  assert.strictEqual(matrix.PACKAGE.team, true);
  assert.strictEqual(matrix.PACKAGE.upgrade, true);
  for (const ledger of ledgers(db)) await settleRewardLedger({ db, ledgerId: ledger._id });
  assert.strictEqual(db.rows("wallets").find((item) => item.userId === "A").availableBalanceFen, 199980);
  assert.strictEqual(db.rows("wallets").find((item) => item.userId === "CITY_A").availableBalanceFen, 2000);
  assert.strictEqual(db.rows("wallets").find((item) => item.userId === "PROVINCE_A").availableBalanceFen, 5000);
});

async function verifyNonPackageMatrix(kind) {
  const referrer = user(`${kind}_A`); const buyer = user(`${kind}_B`, `${kind}_A`); const city = user(`${kind}_CITY`); const province = user(`${kind}_PROVINCE`);
  const db = dbWith({ users: [referrer, buyer, city, province], regionAgents: [region("CITY", "河北省", "唐山市", `${kind}_CITY`), region("PROVINCE", "河北省", "", `${kind}_PROVINCE`)] });
  const value = order(kind, buyer, { kind, priceFen: kind === "SPECIAL" ? 45000 : 19900 });
  const reward = await recordRewardsIfEligible({ db, order: value });
  const performance = await recordPerformanceIfNeeded({ db, order: value });
  const profile = db.rows("agentProfiles").find((item) => item.userId === `${kind}_A`);
  matrix[kind].team = performance.notEligible !== true && performance.alreadyExists !== true;
  matrix[kind].upgrade = Boolean(profile && profile.cumulativeDownlinePerformanceFen === value.payAmountFen && profile.cumulativeDirectValidOrderCount === 1);
  matrix[kind].direct = !ledgers(db).some((item) => item.rewardType === "DIRECT_REWARD");
  matrix[kind].city = !ledgers(db).some((item) => item.rewardType === "CITY_REWARD");
  matrix[kind].province = !ledgers(db).some((item) => item.rewardType === "PROVINCE_REWARD");
  assert.strictEqual(reward.eligible, false);
  assert.strictEqual(ledgers(db).length, 0, `${kind} 不得生成奖励账本流水`);
  assert.strictEqual(matrix[kind].team, true, `${kind} 应计入团队与晋级业绩`);
  assert.strictEqual(matrix[kind].upgrade, true, `${kind} 应更新直属推荐人的晋级业绩`);
}

test("SPECIAL：计团队与晋级业绩，但不生成直属或伞下奖励", () => verifyNonPackageMatrix("SPECIAL"));
test("SINGLE：计团队与晋级业绩，但不生成直属或伞下奖励", () => verifyNonPackageMatrix("SINGLE"));

test("业绩资格可独立关闭代理晋级", async () => {
  const referrer = user("CONFIG_A"); const buyer = user("CONFIG_B", "CONFIG_A");
  const db = dbWith({ users: [referrer, buyer] });
  const value = order("CONFIG_SPLIT", buyer, { kind: "SINGLE", priceFen: 19900 });
  value.performanceConfigSnapshot = { teamPerformanceEligible: true, agentUpgradeEligible: false };
  await recordPerformanceIfNeeded({ db, order: value });
  const profile = db.rows("agentProfiles").find((item) => item.userId === "CONFIG_A");
  assert.strictEqual(profile.cumulativeDownlinePerformanceFen, 19900);
  assert.strictEqual(profile.cumulativeUpgradeDownlinePerformanceFen, 0);
  assert.strictEqual(profile.cumulativeUpgradeDirectValidOrderCount, 0);
});

test("SINGLE/SPECIAL 的现金奖励配置在服务端被标准化关闭", () => {
  const attempted = { directEligible: true, rewardBaseFen: 999900, cityEligible: true, cityRegionRewardFen: 2000, provinceEligible: true, provinceRegionRewardFen: 5000 };
  assert.deepStrictEqual(normalizeCashRewardConfig(attempted, PRODUCT_TYPE.SINGLE), singleRewardConfig());
});

test("包含 PACKAGE 的混合订单必须被服务端规则拒绝", () => {
  const items = [{ productId: "PLAN", quantity: 1 }, { productId: "SINGLE", quantity: 1 }];
  const products = { PLAN: { productType: "PACKAGE" }, SINGLE: { productType: "SINGLE" } };
  assert.strictEqual(validatePackageCheckout(items, products), false);
});

test("季度奖励仅使用季度团队业绩，不依赖商品奖励类型", () => {
  const result = calculateQuarterSettlementPreview({
    periodKey: "2026-Q3",
    users: [{ _id: "A" }],
    agentProfiles: [{ userId: "A", identityLevel: "DISTRICT" }],
    quarterlyPerformance: [{ userId: "A", periodKey: "2026-Q3", identityLevelSnapshot: "DISTRICT", settlementLevel: "DISTRICT", teamPerformanceFen: 10000000 }]
  });
  assert.strictEqual(result.length, 1);
  assert.deepStrictEqual([result[0].teamPerformanceFen, result[0].rateBps, result[0].amountFen], [10000000, 300, 300000]);
});

(async () => {
  let passed = 0;
  for (const item of cases) {
    try { await item.run(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}\n  ${error.message}`); }
  }
  console.log("\n商品 × 奖励类型矩阵（通过表示符合本阶段验收规则）");
  console.log("商品类型 | 团队业绩 | 晋级业绩 | 直属奖励 | 市代奖励 | 省代奖励");
  Object.keys(matrix).forEach((kind) => {
    const row = matrix[kind];
    console.log(`${kind.padEnd(8)} | ${state(row.team)} | ${state(row.upgrade)} | ${state(row.direct)} | ${state(row.city)} | ${state(row.province)}`);
  });
  console.log(`\nReward matrix tests: ${passed}/${cases.length} passed`);
  process.exitCode = passed === cases.length ? 0 : 1;
})();
