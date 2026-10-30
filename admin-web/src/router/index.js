import { createRouter, createWebHashHistory } from "vue-router";
import { refreshAdminSession, adminSession, clearAdminSession } from "../stores/admin-session";
import AdminLayout from "../layouts/AdminLayout.vue";
import LoginPage from "../views/LoginPage.vue";
import { testToolRoutes } from "virtual:test-tools-entry";

const routes = [
  { path: "/login", component: LoginPage, meta: { public: true } },
  {
    path: "/",
    component: AdminLayout,
    meta: { requiresAdmin: true },
    children: [
      { path: "", redirect: "/dashboard" },
      { path: "dashboard", component: () => import("../views/DashboardPage.vue") },
      { path: "products", component: () => import("../views/ProductsPage.vue") },
      { path: "products/new", component: () => import("../views/ProductEditPage.vue") },
      { path: "products/:id", component: () => import("../views/ProductEditPage.vue"), props: true },
      { path: "categories", component: () => import("../views/CategoriesPage.vue") },
      { path: "orders", component: () => import("../views/OrdersPage.vue") },
      { path: "orders/:id", component: () => import("../views/OrderDetailPage.vue"), props: true },
      { path: "users", component: () => import("../views/UsersPage.vue") },
      { path: "users/:id", component: () => import("../views/UserDetailPage.vue"), props: true },
      { path: "agents", component: () => import("../views/AgentsPage.vue") },
      { path: "agents/:id", component: () => import("../views/AgentDetailPage.vue"), props: true },
      { path: "reward-center", component: () => import("../views/RewardCenterPage.vue") },
      { path: "business-audit", component: () => import("../views/BusinessAuditPage.vue") },
      { path: "wallets", component: () => import("../views/WalletsPage.vue") },
      { path: "withdrawals", component: () => import("../views/WithdrawalsPage.vue") },
      { path: "quarter-settlement", component: () => import("../views/QuarterSettlementPage.vue") },
      { path: "region-agents", component: () => import("../views/RegionAgentPage.vue") },
      { path: "replacement-reviews", component: () => import("../views/ReplacementReviewPage.vue") },
      { path: "home-config", component: () => import("../views/HomeConfigPage.vue") },
      { path: "settings", component: () => import("../views/SettingsPage.vue") },
      ...testToolRoutes
    ]
  },
  { path: "/:pathMatch(.*)*", redirect: "/dashboard" }
];

const router = createRouter({
  history: createWebHashHistory(import.meta.env.BASE_URL),
  routes,
});

router.beforeEach(async (to) => {
  if (to.meta.public) return adminSession.checked && adminSession.isAdmin ? "/dashboard" : true;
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

