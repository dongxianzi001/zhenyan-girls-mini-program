const assert = require("assert");
const { withTimeout } = require("../../miniprogram/utils/timeout");
(async () => {
  assert.strictEqual(await withTimeout(Promise.resolve("ok"), 50), "ok");
  await assert.rejects(withTimeout(new Promise(() => {}), 5), /超时/);
  assert.strictEqual(await withTimeout(Promise.resolve("retry"), 50), "retry");
  console.log("Read request timeout and retry passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });