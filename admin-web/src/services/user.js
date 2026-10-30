import { callCloudFunction } from "./cloud";

const call = (action, data) => callCloudFunction("adminUserApi", Object.assign({ action }, data));

export const getUsers = (options) => call("listUsers", options);
export const getUserDetail = (userId) => call("getUserDetail", { userId });
export const updateUserRemark = (userId, adminRemark) => call("updateAdminRemark", { userId, adminRemark });
