import { reactive } from "vue";
import { getAdminStatus, getSessionUser, logout } from "../services/auth";

export const adminSession = reactive({ checked: false, loading: false, isAdmin: false, user: null });
let refreshRequest;
let logoutRequest;

export function refreshAdminSession() {
  if (logoutRequest) return logoutRequest.then(() => adminSession);
  if (refreshRequest) return refreshRequest;
  adminSession.loading = true;
  const request = Promise.resolve().then(async () => {
    try {
      const user = await getSessionUser();
      if (refreshRequest !== request) return adminSession;
      const status = user ? await getAdminStatus() : null;
      if (refreshRequest === request) {
        adminSession.user = user || null;
        adminSession.isAdmin = status?.isAdmin === true;
      }
    } catch (_) {
      if (refreshRequest === request) Object.assign(adminSession, { user: null, isAdmin: false });
    } finally {
      if (refreshRequest === request) {
        refreshRequest = null;
        Object.assign(adminSession, { checked: true, loading: false });
      }
    }
    return adminSession;
  });
  refreshRequest = request;
  return request;
}

export function clearAdminSession() {
  if (logoutRequest) return logoutRequest;
  refreshRequest = null;
  Object.assign(adminSession, { checked: true, loading: false, isAdmin: false, user: null });
  logoutRequest = Promise.resolve().then(logout).catch(() => {}).finally(() => { logoutRequest = null; });
  return logoutRequest;
}
