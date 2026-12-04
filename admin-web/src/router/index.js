import { createRouter, createWebHashHistory } from "vue-router";
import { refreshAdminSession, adminSession, clearAdminSession } from "../stores/admin-session";
import AdminLayout from "../layouts/AdminLayout.vue";
import LoginPage from "../views/LoginPage.vue";
import { testToolRoutes } from "virtual:test-tools-entry";
import { adminEnvironment } from "../config/environment";
import { financePages } from "../config/finance-pages";

const formal = adminEnvironment.environmentName === "production";
const homePath = formal ? "/products" : "/dashboard";

const routes = [
  { path: "/login", component: LoginPage, meta: { public: true } },
  {
    path: "/",
    component: AdminLayout,
    meta: { requiresAdmin: true },
    children: [
      { path: "", redirect: homePath },
      ...(formal ? financePages.map(({ slug, title }) => ({
        path: "finance/" + slug,
        component: slug === "withdrawals" ? () => import("../views/WithdrawalsPage.vue") : () => import("../views/FinancePage.vue"),
        props: slug === "withdrawals" ? { financeOnly: true } : { section: slug, title },
        meta: { formal: true }
      })) : []),
      { path: "dashboard", component: () => import("../views/DashboardPage.vue") },
      { path: "products", component: () => import("../views/ProductsPage.vue"), meta: { formal: true } },
      { path: "products/new", component: () => import("../views/ProductEditPage.vue") },
      { path: "products/:id", component: () => import("../views/ProductEditPage.vue"), props: true, meta: { formal: true } },
      { path: "categories", component: () => import("../views/CategoriesPage.vue") },
      { path: "orders", component: () => import("../views/OrdersPage.vue"), meta: { formal: true } },
      { path: "orders/:id", component: () => import("../views/OrderDetailPage.vue"), props: true, meta: { formal: true } },
      { path: "users", component: () => import("../views/UsersPage.vue"), meta: { formal: true } },
      { path: "users/:id", component: () => import("../views/UserDetailPage.vue"), props: true, meta: { formal: true } },
      { path: "agents", component: () => import("../views/AgentsPage.vue"), meta: { formal: true } },
      { path: "agents/:id", component: () => import("../views/AgentDetailPage.vue"), props: true, meta: { formal: true } },
      { path: "reward-center", component: () => import("../views/RewardCenterPage.vue"), meta: { formal: true } },
      { path: "reward-records", component: () => import("../views/V3OperatingRecordsPage.vue"), meta: { formal: true } },
      { path: "monthly-promotions", component: () => import("../views/V3OperatingRecordsPage.vue"), props: { promotion: true }, meta: { formal: true } },
      ...(formal ? [{ path: "weekly-settlement", component: () => import("../views/FormalWeeklySettlementPage.vue"), meta: { formal: true } }] : []),
      { path: "business-audit", component: () => import("../views/BusinessAuditPage.vue") },
      { path: "wallets", component: () => import("../views/WalletsPage.vue") },
      { path: "withdrawals", component: () => import("../views/WithdrawalsPage.vue"), meta: { formal: true } },
      { path: "quarter-settlement", component: () => import("../views/QuarterSettlementPage.vue") },
      { path: "region-agents", component: () => import("../views/RegionAgentPage.vue") },
      { path: "replacement-reviews", component: () => import("../views/ReplacementReviewPage.vue") },
      { path: "home-config", component: () => import("../views/HomeConfigPage.vue"), meta: { formal: true } },
      { path: "settings", component: () => import("../views/SettingsPage.vue") },
      { path: "operations-settings", component: () => import("../views/V3SettingsPage.vue"), meta: { formal: true } },
      ...testToolRoutes
    ]
  },
  { path: "/:pathMatch(.*)*", redirect: homePath }
];

const router = createRouter({
  history: createWebHashHistory(import.meta.env.BASE_URL),
  routes,
});

router.beforeEach(async (to) => {
  if (to.meta.public) return adminSession.checked && adminSession.isAdmin ? homePath : true;
  if (formal && !to.meta.formal) return homePath;
  if (to.meta.testOnly && testToolRoutes.length === 0) return "/settings";
  await refreshAdminSession();
  if (!adminSession.user) return "/login";
  if (!adminSession.isAdmin) {
    await clearAdminSession();
    return { path: "/login", query: { reason: "forbidden" } };
  }
  return true;
});

export default router;

