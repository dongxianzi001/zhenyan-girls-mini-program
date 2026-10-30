import { reactive } from "vue";
import { getAdminStatus, getSessionUser, logout } from "../services/auth";
export const adminSession = reactive({ checked: false, loading: false, isAdmin: false, user: null });
export async function refreshAdminSession() {
  if (adminSession.loading) return adminSession;
  adminSession.loading = true;
  try {
    const user = await getSessionUser();
    if (!user) { adminSession.user = null; adminSession.isAdmin = false; return adminSession; }
    const status = await getAdminStatus();
    adminSession.user = user; adminSession.isAdmin = status.isAdmin === true;
    return adminSession;
  } catch (error) { adminSession.user = null; adminSession.isAdmin = false; return adminSession; }
  finally { adminSession.checked = true; adminSession.loading = false; }
}
export async function clearAdminSession() { try { await logout(); } catch (error) {} adminSession.checked = true; adminSession.isAdmin = false; adminSession.user = null; }
