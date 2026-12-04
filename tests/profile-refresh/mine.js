const assert = require('assert');
const Module = require('module');
let page, revision = 0, calls = 0, resolveLoad;
global.Page = (definition) => { page = definition; };
const user = { getProfileRevision: () => revision };
const original = Module.prototype.require;
try { Module.prototype.require = function(name) { return name === '../../services/user' ? user : original.apply(this, arguments); }; require('../../miniprogram/pages/mine/index.js'); } finally { Module.prototype.require = original; }
page.syncTabBar = () => {};
page.loadMineData = () => { calls++; return Promise.resolve(); };
(async () => {
  page.loadedAt = Date.now(); page.onShow(); assert.strictEqual(calls, 0);
  revision = 1; page.onShow(); assert.strictEqual(calls, 1);
  page.loadedAt = Date.now();
  page.mineLoadPromise = new Promise((resolve) => { resolveLoad = resolve; }).finally(() => { page.mineLoadPromise = null; });
  revision = 2; page.onShow(); assert.strictEqual(calls, 1);
  resolveLoad(); await new Promise((resolve) => setImmediate(resolve)); assert.strictEqual(calls, 2);
  console.log('Mine profile return refresh test passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });