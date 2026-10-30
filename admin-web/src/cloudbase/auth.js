import { cloudApp } from "./app";
import { adminEnvironment } from "../config/environment";

function getAuth() {
  if (!cloudApp) {
    const error = new Error(adminEnvironment.errorCode || "CLOUDBASE_ENVIRONMENT_NOT_READY");
    error.code = adminEnvironment.errorCode || "CLOUDBASE_ENVIRONMENT_NOT_READY";
    throw error;
  }
  return cloudApp.auth();
}

export async function signInWithPassword(username, password) {
  const response = await getAuth().signInWithPassword({ username, password });
  if (response && response.error) throw new Error(response.error.message || "登录失败，请检查账号和密码");
  return response && response.data;
}
export function getCurrentUser() { return getAuth().getCurrentUser(); }
export function signOut() { return getAuth().signOut(); }
