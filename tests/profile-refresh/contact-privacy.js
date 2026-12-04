const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const { createRequire } = require("module");
const file = path.resolve(__dirname, "../../cloudfunctions/businessApi/index.js");
const source = fs.readFileSync(file, "utf8");
const localRequire = createRequire(file);
const reads = [];
const database = {
  command: { in: (values) => values, aggregate: { sum: (value) => value } },
  collection(name) {
    return {
      where(query) {
        reads.push({ name, query });
        return {
          skip() { return this; },
          limit() { return this; },
          async get() {
            if (name === "users" && query.openid === "owner-openid") return { data: [{ _id: "owner", openid: "owner-openid" }] };
            if (name === "users" && query.referrerUserId === "owner") return { data: [{ _id: "member", phone: "13900000000" }] };
            return { data: [] };
          }
        };
      },
      aggregate: () => ({ match() { return this; }, group() { return this; }, async end() { return { list: [] }; } })
    };
  }
};
const cloud = { init() {}, getWXContext: () => ({ OPENID: "owner-openid" }), database: () => database };
const sandbox = { exports: {}, process: { env: {} }, console, require: (name) => name === "wx-server-sdk" ? cloud : localRequire(name) };
vm.runInNewContext(source + "\nexports.testMemberView = memberView;", sandbox, { filename: file });
const metrics = { profileMap: {}, quarterlyMap: {}, quarterPerformanceMap: {}, performanceMap: {}, directMap: {} };
for (const direct of [true, false]) {
  const view = sandbox.exports.testMemberView({ _id: "member", phone: "13900000000", participantStatus: "ACTIVE" }, metrics, direct);
  assert.equal(view.maskedPhone, "139****0000");
  assert.equal(view.contactPhone, "");
  assert.equal(view.canCopyPhone, false);
  assert(!JSON.stringify(view).includes("13900000000"));
}
assert.match(source, /referrerSummary: referrer \? \{[\s\S]*?contactPhone: ""[\s\S]*?canCopyPhone: false/);

(async () => {
  const prod = "cloud1-d0gg4j781065160fc";
  const test = "zhenyan-test-d2grtc0azb3718b06";
  const event = { action: "listMyDirectMembers", openid: "forged-openid", userId: "forged-user", envId: prod };
  const { main } = sandbox.exports;
  assert.equal((await main(event, { namespace: prod })).code, "BUSINESS_ENVIRONMENT_REQUIRED");
  sandbox.process.env.TCB_ENV = prod;
  assert.equal((await main(event, { namespace: test })).code, "BUSINESS_ENVIRONMENT_REQUIRED");
  assert.equal(reads.length, 0);
  for (const envId of [prod, test]) {
    sandbox.process.env.TCB_ENV = envId;
    const result = await main(event, { namespace: envId });
    assert.equal(result.success, true, result.message);
    assert.equal(result.data.list.length, 1);
    assert.equal(result.data.list[0].maskedPhone, "139****0000");
    assert.equal(result.data.list[0].contactPhone, "");
    assert(!JSON.stringify(result).includes("13900000000"));
  }
  assert.equal(reads.filter(({ query }) => query.openid === "owner-openid").length, 2);
  assert(!JSON.stringify(reads).includes("forged-"));
  console.log("Business contact responses use trusted environments and never expose full phone numbers");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
