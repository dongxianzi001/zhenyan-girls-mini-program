<script setup>
import { computed, onBeforeUnmount, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessageBox } from "element-plus";
import { adminSession, clearAdminSession } from "../stores/admin-session";
import { adminEnvironment } from "../config/environment";
import { testToolsMenuItem } from "virtual:test-tools-entry";
import { financePages } from "../config/finance-pages";

const route = useRoute();
const router = useRouter();
const formal = adminEnvironment.environmentName === "production";
const activePath = computed(() => {
  const path = route.path;
  if (path === "/monthly-promotions" || path.startsWith("/agents/")) return "/agents";
  if (path === "/reward-records") return formal ? "/weekly-settlement" : "/reward-center";
  return ["/products", "/orders", "/users"].find((section) => path.startsWith(section + "/")) || path;
});
const userLabel = computed(() => adminSession.user && (adminSession.user.username || adminSession.user.email || "管理员") || "管理员");

async function handleLogout() {
  try {
    await ElMessageBox.confirm("确定退出当前管理后台吗？", "退出登录", { type: "warning" });
    await clearAdminSession();
    router.replace("/login");
  } catch (error) {}
}

async function handleForbidden() {
  await clearAdminSession();
  router.replace({ path: "/login", query: { reason: "forbidden" } });
}

onMounted(() => window.addEventListener("admin-forbidden", handleForbidden));
onBeforeUnmount(() => window.removeEventListener("admin-forbidden", handleForbidden));
</script>

<template>
  <el-container class="admin-shell">
    <el-aside width="232px" class="sidebar">
      <div class="brand"><span class="brand-mark">臻</span><span>臻颜少女管理后台</span></div>
      <el-menu :default-active="activePath" router class="side-menu">
        <el-menu-item v-if="!formal" index="/dashboard">首页</el-menu-item>
        <el-menu-item index="/products">商品管理</el-menu-item>
        <el-menu-item v-if="!formal" index="/categories">分类管理</el-menu-item>
        <el-menu-item index="/orders">订单管理</el-menu-item>
        <el-menu-item index="/users">用户管理</el-menu-item>
        <el-menu-item index="/agents">代理管理</el-menu-item>
        <el-menu-item index="/reward-center">{{ formal ? '全国双池' : '奖励中心' }}</el-menu-item>
        <el-menu-item v-if="formal" index="/weekly-settlement">周结记录</el-menu-item>
        <el-menu-item v-if="!formal" index="/business-audit">业务审计</el-menu-item>
        <el-menu-item v-if="!formal" index="/wallets">结算额度账本</el-menu-item>
        <el-menu-item index="/withdrawals">{{ formal ? '提现管理' : '结算申请' }}</el-menu-item>
        <el-menu-item v-if="!formal" index="/quarter-settlement">季度结算</el-menu-item>
        <el-menu-item v-if="!formal" index="/region-agents">历史区域负责人</el-menu-item>
        <el-menu-item index="/home-config">首页运营</el-menu-item>
        <el-menu-item index="/operations-settings">运营设置</el-menu-item>
        <el-sub-menu v-if="formal" index="/finance">
          <template #title>财务管理</template>
          <el-menu-item v-for="item in financePages" :key="item.slug" :index="'/finance/' + item.slug">{{ item.title }}</el-menu-item>
        </el-sub-menu>
        <component :is="testToolsMenuItem" v-if="!formal && testToolsMenuItem" />
        <el-menu-item v-if="!formal" index="/replacement-reviews">人员顶替审核</el-menu-item>
      </el-menu>
    </el-aside>
    <el-container>
      <el-header class="topbar">
        <div class="topbar-title"><b>管理控制台</b><span class="environment-badge" :class="`environment-badge--${adminEnvironment.environmentName}`">{{ adminEnvironment.label }}</span></div>
        <div class="topbar-user"><span>{{ userLabel }}</span><el-button link type="primary" @click="handleLogout">退出登录</el-button></div>
      </el-header>
      <el-main class="content"><router-view /></el-main>
    </el-container>
  </el-container>
</template>
