const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const path = require("path");
let app, calls = [], resolveInvite;
const referral = { acceptSharedInvite: (code) => { calls.push(code); return new Promise((resolve) => { resolveInvite = resolve; }); } };
const mocks = { "./services/user": {}, "./services/product": {}, "./services/cart": {}, "./config/environment": {}, "./utils/cloud": {}, "./services/referral": referral };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../miniprogram/app.js"), "utf8"), { require: (name) => mocks[name], App: (value) => { app = value; }, console });
app.globalData = { cloudEnvironment: { valid: false } };
app.ensureCurrentUserReady = () => Promise.resolve();
app.acceptInviteFromOptions({ query: { inviteCode: "parent12" } });
assert.strictEqual(calls.length, 0);
app.globalData.cloudEnvironment.valid = true;
app.acceptInviteFromOptions({ query: { inviteCode: "parent12" } });
app.acceptInviteFromOptions({ query: { inviteCode: "PARENT12" } });
setImmediate(() => {
  try {
    assert.deepStrictEqual(calls, ["PARENT12"]);
    resolveInvite({ recorded: true });
    setImmediate(() => {
      try { assert.strictEqual(app.globalData.pendingInviteCode, ""); console.log("V3 shared invite startup tests passed"); }
      catch (error) { console.error(error); process.exitCode = 1; }
    });
  } catch (error) { console.error(error); process.exitCode = 1; }
});
