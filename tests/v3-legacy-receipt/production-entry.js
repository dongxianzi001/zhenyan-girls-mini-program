const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const orderPackage = path.resolve(process.argv[2]);
const entrySource = fs.readFileSync(path.join(orderPackage, "index.js"), "utf8");
const calls = [];
const entry = { exports: {} };
vm.runInNewContext(entrySource, {
  exports: entry.exports,
  require(moduleName) {
    return { main: (event, context) => { calls.push([moduleName, event.action, context, event.zhenyanClientVersion]); } };
  }
});

const trustedContext = { ENV: "cloud1-d0gg4j781065160fc" };
entry.exports.main({ action: "getOrderDetail" }, trustedContext);
assert.equal(entry.exports.main({ action: "getOrderDetail", zhenyanClientVersion: 2 }, trustedContext).code, "INVALID_CLIENT_VERSION");
entry.exports.main({ action: "getOrderDetail", zhenyanClientVersion: 3 }, trustedContext);
assert.deepEqual(calls, [
  ["./legacy/index.js", "getOrderDetail", trustedContext, undefined],
  ["./formal/index.js", "getOrderDetail", trustedContext, undefined]
]);

const { legacyWhere } = require(path.join(orderPackage, "legacy/legacy-commerce-scope.js"));
const db = { command: { nin: (values) => ({ excludes: values }), and: (clauses) => ({ all: clauses }) } };
const matches = (row, filter) => filter.all ? filter.all.every((clause) => matches(row, clause))
  : Object.entries(filter).every(([key, value]) => value?.excludes ? !value.excludes.includes(row[key]) : row[key] === value);
const legacy = { _id: "receipt", openid: "owner" };
const orderFilter = legacyWhere(db, { _id: "receipt", openid: "owner" });
assert.equal(matches(legacy, orderFilter), true);
assert.equal(matches({ ...legacy, openid: "another" }, orderFilter), false);
for (const marker of [{ economicDomain: "V3" }, { fundDomain: "FORMAL" }, { fundDomain: "TEST_SIMULATION" }, { isTestData: true }]) {
  assert.equal(matches({ ...legacy, ...marker }, orderFilter), false);
}
assert.equal(matches({ ...legacy, economicDomain: "V2", isTestData: false }, legacyWhere(db, {})), true);

console.log("Production entry selection and V2 source predicate passed");
