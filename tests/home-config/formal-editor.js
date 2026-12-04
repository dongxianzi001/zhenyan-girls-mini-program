const assert = require("node:assert/strict");
const Module = require("node:module");

const namespace = "cloud1-d0gg4j781065160fc";
const testNamespace = "zhenyan-test-d2grtc0azb3718b06";
const legacy = { _id: "legacy", enabled: true, hero: { title: "历史首页", image: `cloud://${testNamespace}.bucket/demo.jpg` },
  featuredPackages: [{ productId: "historical-package" }] };
const data = { homeConfigs: [legacy], v3HomeConfigs: [], products: [
  { _id: "formal-package", productType: "PACKAGE", economicDomain: "V3", fundDomain: "FORMAL", isTestData: false, enabled: true },
  { _id: "test-package", productType: "PACKAGE", economicDomain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, enabled: true }
] };
let writes = 0;
let uploadedPath = "";
let authorized = false;
const db = {
  command: { in: (values) => values },
  serverDate: () => new Date("2026-11-20T00:00:00Z"),
  runTransaction: (callback) => callback(db),
  collection(name) {
    assert(Object.hasOwn(data, name), name);
    return {
      where(filter) {
        const matches = () => data[name].filter((row) => Object.entries(filter).every(([key, value]) =>
          Array.isArray(value) ? value.includes(row[key]) : value === row[key]));
        return { limit() { return this; }, async get() { return { data: matches() }; } };
      },
      async add({ data: value }) { writes++; assert.equal(name, "v3HomeConfigs"); data[name].push(value); },
      doc(id) {
        return { async update({ data: value }) { writes++; assert.equal(name, "v3HomeConfigs");
          const row = data[name].find((item) => item._id === id);
          Object.assign(row, value);
          return { stats: { updated: 1 } };
        } };
      }
    };
  }
};

const original = Module.prototype.require;
let shop, admin;
try {
  Module.prototype.require = function (name) {
    if (name === "wx-server-sdk") return { init() {}, database: () => db, async uploadFile({ cloudPath }) {
      uploadedPath = cloudPath;
      return { fileID: `cloud://${namespace}.bucket/${cloudPath}` };
    } };
    if (name === "./adminIdentity") return { isAdmin: async () => ({ isAdmin: authorized, identity: { uid: "fixture-admin" } }) };
    return original.apply(this, arguments);
  };
  shop = require("../../cloudfunctions/homeConfigApi/index.js");
  admin = require("../../cloudfunctions/adminHomeConfigApi/index.js");
} finally { Module.prototype.require = original; }

async function main() {
  const context = { namespace };
  const read = { action: "getHomeConfig" };
  const save = (config, expectedRevision = 0) => admin.main({ action: "updateHomeConfig", config, expectedRevision }, context);
  process.env.TCB_ENV = namespace;
  delete process.env.SCF_NAMESPACE;
  process.env.V3_FORMAL_ORDER_RELEASE = "enabled";
  process.env.V3_FORMAL_ADMIN_RELEASE = "enabled";
  delete process.env.V3_FORMAL_HOME_CONFIG;
  assert.equal((await admin.main({ ...read, V3_FORMAL_HOME_CONFIG: "enabled" }, context)).code, "TEST_ENVIRONMENT_REQUIRED");
  assert.equal((await shop.main(read, context)).data.hero.title, "历史首页");
  process.env.V3_FORMAL_HOME_CONFIG = "enabled";
  assert.equal((await admin.main(read, { namespace: testNamespace })).code, "TEST_ENVIRONMENT_REQUIRED");
  assert.equal((await admin.main(read, context)).code, "ADMIN_FORBIDDEN");
  assert.equal((await save({})).code, "ADMIN_FORBIDDEN");
  authorized = true;
  const initial = (await admin.main(read, context)).data;
  assert.equal(initial.formalHome, true);
  assert.equal(initial.revision, 0);
  assert.equal(initial.hero.title, "历史首页");
  assert.equal(initial.hero.image, "");
  assert.deepEqual(initial.featuredPackages, []);
  const upload = { action: "uploadHomeHero", mimeType: "image/png", fileBase64: Buffer.from("invalid").toString("base64") };
  assert.equal((await admin.main(upload, context)).code, "INVALID_IMAGE");
  assert.equal(uploadedPath, "");
  const file = await admin.main({ ...upload, fileBase64: Buffer.from("89504e470d0a1a0a", "hex").toString("base64") }, context);
  assert.match(uploadedPath, /^v3-formal-home-config\//);
  assert.equal((await save(legacy)).code, "INVALID_IMAGE_ENVIRONMENT");
  assert.equal((await save({ featuredPackages: [{ productId: "test-package" }] })).code, "INVALID_FEATURED_PACKAGE");
  assert.equal(writes, 0);
  const config = { enabled: true, hero: { title: "V3 首页", image: file.data.fileID }, featuredPackages: [{ productId: "formal-package" }] };
  assert.equal((await save(config)).data.revision, 1);
  assert.equal((await save(config)).code, "HOME_CONFIG_CHANGED");
  const published = (await shop.main(read, context)).data;
  assert.equal(published.hero.title, config.hero.title);
  assert.equal(published.hero.image, file.data.fileID);
  assert.equal(published.featuredPackages[0].productId, "formal-package");
  assert.equal(Object.hasOwn(published, "revision"), false);
  assert.equal((await save({ ...config, enabled: false }, 1)).data.revision, 2);
  assert.equal((await shop.main(read, context)).data.hero.title, "臻颜少女");
  assert.equal(data.v3HomeConfigs.length, 1);
  assert.equal(writes, 2);
  assert.equal(data.homeConfigs[0].hero.title, "历史首页");
  console.log("Formal homepage editor and storefront share an isolated configuration");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
