const assert = require('assert');
const Module = require('module');
let update = false;
const cloud = { getCloudReadyPromise: async () => {}, callFunction: async ({ data }) => {
  const responses = { ensureUser: { user: { _id: 'user', nickname: 'old', status: 'active' } }, ensureV3Member: { member: { domain: 'V3', userId: 'user' } }, updateProfile: { user: { _id: 'user', nickname: 'new' } } };
  if (data.action === 'updateProfile') update = true;
  return { result: { success: true, data: responses[data.action] } };
} };
const original = Module.prototype.require;
try { Module.prototype.require = function(name) { return name === '../utils/cloud' ? cloud : original.apply(this, arguments); }; global.userService = require('../../miniprogram/services/user'); } finally { Module.prototype.require = original; }
(async () => {
  assert.strictEqual((await userService.ensureCurrentUserReady()).user.nickname, 'old');
  assert.strictEqual(userService.getProfileRevision(), 0);
  await userService.updateProfile({ nickname: 'new' });
  assert.strictEqual(update, true);
  assert.strictEqual(userService.getProfileRevision(), 1);
  const user = (await userService.ensureCurrentUserReady()).user;
  assert.strictEqual(user.nickname, 'new'); assert.strictEqual(user.status, 'active');
  console.log('Profile cache refresh test passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });