exports.main = function main(event = {}, context = {}) {
  const hasVersion = Object.prototype.hasOwnProperty.call(event, "zhenyanClientVersion");
  if (!hasVersion) return require("./legacy/index.js").main(event, context);
  if (event.zhenyanClientVersion !== 3) {
    return { success: false, code: "INVALID_CLIENT_VERSION", message: "请更新后重试" };
  }
  const { zhenyanClientVersion, ...input } = event;
  return require("./formal/index.js").main(input, context);
};
