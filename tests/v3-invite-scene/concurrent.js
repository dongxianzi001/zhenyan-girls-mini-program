const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const path = require("path");

let app;
const calls = [];
const pending = [];
const referral = { acceptSharedInvite(code) {
  calls.push(code);
  return new Promise((resolve, reject) => pending.push({ resolve, reject }));
} };
const mocks = { "./services/user": {}, "./services/product": {}, "./services/cart": {},
  "./config/environment": {}, "./utils/cloud": {}, "./services/referral": referral };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../miniprogram/app.js"), "utf8"),
  { require: (name) => mocks[name], App: (value) => { app = value; }, console });
app.globalData = { cloudEnvironment: { valid: true } };
let resolveUser;
app.ensureCurrentUserReady = () => new Promise((resolve) => { resolveUser = resolve; });
const show = (code) => app.acceptInviteFromOptions({ query: { inviteCode: code } });
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function main() {
  show("FIRST123");
  show("SECOND12");
  assert.deepStrictEqual(calls, []);
  resolveUser();
  await tick();
  assert.deepStrictEqual(calls, ["FIRST123"]);
  pending.shift().resolve({ recorded: true });
  await tick();
  resolveUser();
  await tick();
  assert.deepStrictEqual(calls, ["FIRST123", "SECOND12"]);
  pending.shift().resolve({ recorded: false, reason: "CANDIDATE_EXISTS" });
  await tick();
  assert.strictEqual(app.globalData.pendingInviteCode, "");

  show("THIRD123");
  show("FOURTH12");
  resolveUser();
  await tick();
  pending.shift().reject({ code: "NETWORK_ERROR" });
  await tick();
  resolveUser();
  await tick();
  assert.deepStrictEqual(calls, ["FIRST123", "SECOND12", "THIRD123", "FOURTH12"]);
  pending.shift().resolve({ recorded: true });
  await tick();
  assert.strictEqual(app.globalData.pendingInviteCode, "");
  console.log("V3 shared invitation serialization tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
