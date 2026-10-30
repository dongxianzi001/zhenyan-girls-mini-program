const cloud = require("../utils/cloud");
const userService = require("./user");

function getMyAgentInfo() {
  return userService.ensureCurrentUserReady().then(() => cloud.callFunction({ name: "orderApi", data: { action: "getMyAgentInfo" } })).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(result.message || "业绩信息加载失败");
      error.code = result.code || "INTERNAL_ERROR";
      throw error;
    }
    return result.data;
  });
}

module.exports = { getMyAgentInfo };
