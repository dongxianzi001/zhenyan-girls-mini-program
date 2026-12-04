const cloud = require("wx-server-sdk");
const adminIdentity = require("./adminIdentity");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

exports.main = async (event = {}, context = {}) => {
  if (event.action !== "getAdminStatus") {
    return { success: false, code: "INVALID_REQUEST", message: "Unsupported action" };
  }
  try {
    const result = await adminIdentity.isAdmin(db, context);
    return { success: true, data: { isAdmin: result.isAdmin } };
  } catch (error) {
    console.error("adminAuthApi failed", error);
    return { success: false, code: "INTERNAL_ERROR", message: "Admin authentication service unavailable" };
  }
};
