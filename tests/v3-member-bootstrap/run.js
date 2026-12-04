const assert = require("assert");
const cloudPath = require.resolve("../../miniprogram/utils/cloud");
const userPath = require.resolve("../../miniprogram/services/user");

function loadUser(callFunction) {
  const previous = require.cache[cloudPath];
  require.cache[cloudPath] = { id: cloudPath, filename: cloudPath, loaded: true, exports: {
    getCloudReadyPromise: () => Promise.resolve(), callFunction
  } };
  delete require.cache[userPath];
  const user = require(userPath);
  if (previous) require.cache[cloudPath] = previous;
  else delete require.cache[cloudPath];
  return user;
}

const success = (data) => ({ result: { success: true, data } });
async function main() {
  const calls = [];
  let fail = true;
  let wrongIdentity = false;
  const user = loadUser(async ({ name, data }) => {
    assert.strictEqual(name, "userApi");
    calls.push(data);
    if (data.action === "ensureUser") return success({ user: { _id: "user-a" } });
    assert.deepStrictEqual(data, { action: "ensureV3Member" });
    if (fail) return { result: { success: false, code: "TEMPORARY", message: "retry" } };
    return success({ member: { domain: "V3", userId: wrongIdentity ? "user-b" : "user-a", identityLevel: "MEMBER" } });
  });
  await assert.rejects(user.ensureCurrentUserReady(), { code: "TEMPORARY" });
  fail = false;
  wrongIdentity = true;
  await assert.rejects(user.ensureCurrentUserReady(), { code: "V3_MEMBER_IDENTITY_INVALID" });
  wrongIdentity = false;
  const a = user.ensureCurrentUserReady();
  const b = user.ensureCurrentUserReady();
  assert.strictEqual(a, b);
  const result = await a;
  assert.strictEqual(result.v3Member.identityLevel, "MEMBER");
  assert.strictEqual(result.v3Member.userId, "user-a");
  assert.deepStrictEqual(calls.map((c) => c.action), ["ensureUser", "ensureV3Member", "ensureUser", "ensureV3Member", "ensureUser", "ensureV3Member"]);
  await user.ensureCurrentUserReady();
  assert.strictEqual(calls.length, 6);
  const malformed = loadUser(async ({ data }) => data.action === "ensureUser"
    ? success({ user: {} }) : success({ member: { domain: "V3" } }));
  await assert.rejects(malformed.ensureCurrentUserReady(), { code: "V3_MEMBER_IDENTITY_INVALID" });
  console.log("V3 member bootstrap tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
