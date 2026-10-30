import { getCurrentUser, signInWithPassword, signOut } from "../cloudbase/auth";
import { callCloudFunction } from "./cloud";
export async function login(username, password) { await signInWithPassword(username, password); return getCurrentUser(); }
export function getSessionUser() { return getCurrentUser(); }
export function getAdminStatus() { return callCloudFunction("adminAuthApi", { action: "getAdminStatus" }); }
export function logout() { return signOut(); }
