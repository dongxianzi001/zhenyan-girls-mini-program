const assert = require("assert");
const Module = require("module");
let page, resolveUpload, expire, hidden = 0;
const messages = [];
global.Page = (value) => { page = value; };
global.wx = { showLoading() {}, hideLoading() { hidden++; }, showToast(value) { messages.push(value.title); } };
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../utils/cloud") return { uploadFile: () => new Promise((resolve) => { resolveUpload = resolve; }) };
    return originalRequire.apply(this, arguments);
  };
  require("../../miniprogram/pages/profile/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (values) {
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith("form.")) this.data.form[key.slice(5)] = value;
    else this.data[key] = value;
  }
};
page.data.form.avatarUrl = "cloud://old-avatar";
(async () => {
  const originalTimeout = global.setTimeout;
  global.setTimeout = (fn) => { expire = fn; return 0; };
  try {
    page.chooseAvatar({ detail: { avatarUrl: "temp-avatar" } });
    assert.strictEqual(page.data.uploadingAvatar, true);
    expire();
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(page.data.uploadingAvatar, false);
    assert.strictEqual(hidden, 1);
    assert.strictEqual(page.data.form.avatarUrl, "cloud://old-avatar");
    assert(messages.includes("头像上传失败"));
    resolveUpload({ fileID: "cloud://late-avatar" });
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(page.data.form.avatarUrl, "cloud://old-avatar");
  } finally { global.setTimeout = originalTimeout; }
  console.log("Profile avatar upload timeout and late response handling passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
