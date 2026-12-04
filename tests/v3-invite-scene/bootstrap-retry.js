const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let app;
let attempts = 0;
const calls = [];
const mocks = {
  "./services/user": { ensureCurrentUserReady: () => ++attempts === 1
    ? Promise.reject(Object.assign(new Error("offline"), { code: "NETWORK_ERROR" }))
    : Promise.resolve({ user: { inviteCode: "OWNCODE1" } }) },
  "./services/product": {}, "./services/cart": {}, "./config/environment": {}, "./utils/cloud": {},
  "./services/referral": { acceptSharedInvite: (code) => { calls.push(code); return Promise.resolve({ recorded: true }); } }
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../miniprogram/app.js"), "utf8"),
  { require: (name) => mocks[name], App: (value) => { app = value; }, console });
app.globalData = { cloudEnvironment: { valid: true } };
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function main() {
  app.acceptInviteFromOptions({ query: { inviteCode: "PARENT12" } });
  await tick();
  assert.strictEqual(app.globalData.pendingInviteCode, "PARENT12");
  assert.deepStrictEqual(calls, []);
  await app.ensureCurrentUserReady();
  await tick();
  assert.deepStrictEqual(calls, ["PARENT12"]);
  assert.strictEqual(app.globalData.pendingInviteCode, "");
  console.log("V3 shared invitation bootstrap recovery passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
