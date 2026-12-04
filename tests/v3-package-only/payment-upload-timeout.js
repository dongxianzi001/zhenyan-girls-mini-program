const assert = require("assert");
const Module = require("module");

let page, chooser, resolveUpload, expire;
const messages = [];
global.Page = (value) => { page = value; };
global.wx = {
  chooseImage: (options) => { chooser = options; },
  showToast: (options) => messages.push(options.title)
};
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../utils/cloud") return { uploadFile: () => new Promise((resolve) => { resolveUpload = resolve; }) };
    return originalRequire.apply(this, arguments);
  };
  require("../../miniprogram/pages/payment/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (values) { Object.assign(this.data, values); };
page.orderId = "test-order";
page.data.proofImage = "cloud://existing";

(async () => {
  const originalTimeout = global.setTimeout;
  global.setTimeout = (fn) => { expire = fn; return 0; };
  try {
    page.chooseProof();
    chooser.success({ tempFilePaths: ["test.jpg"] });
    chooser.complete();
    assert.strictEqual(page.data.uploading, true);
    expire();
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(page.data.uploading, false);
    assert.strictEqual(page.data.proofImage, "cloud://existing");
    assert(messages.includes("付款凭证上传失败"));
    page.removeProof();
    resolveUpload({ fileID: "cloud://late" });
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(page.data.proofImage, "");
  } finally { global.setTimeout = originalTimeout; }
  console.log("Payment proof upload timeout and late response handling passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
