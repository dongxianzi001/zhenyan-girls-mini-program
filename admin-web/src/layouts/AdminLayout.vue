<script setup>
import { computed, onBeforeUnmount, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessageBox } from "element-plus";
import { adminSession, clearAdminSession } from "../stores/admin-session";
import { adminEnvironment } from "../config/environment";
import { testToolsMenuItem } from "virtual:test-tools-entry";

const route = useRoute();
const router = useRouter();
const activePath = computed(() => route.path.startsWith("/products/") ? "/products" : route.path.startsWith("/orders/") ? "/orders" : route.path.startsWith("/users/") ? "/users" : route.path.startsWith("/agents/") ? "/agents" : route.path);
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
      <div class="brand"><span class="brand-mark">B</span><span>臻选美妆后台</span></div>
      <el-menu :default-active="activePath" router class="side-menu">
        <el-menu-item index="/dashboard">首页</el-menu-item>
        <el-menu-item index="/products">商品管理</el-menu-item>
        <el-menu-item index="/categories">分类管理</el-menu-item>
        <el-menu-item index="/orders">订单管理</el-menu-item>
        <el-menu-item index="/users">用户管理</el-menu-item>
        <el-menu-item index="/agents">代理管理</el-menu-item>
        <el-menu-item index="/reward-center">奖励中心</el-menu-item>
        <el-menu-item index="/business-audit">业务审计</el-menu-item>
        <el-menu-item index="/wallets">结算额度账本</el-menu-item>
        <el-menu-item index="/withdrawals">结算申请</el-menu-item>
        <el-menu-item index="/quarter-settlement">季度结算</el-menu-item>
        <el-menu-item index="/region-agents">历史区域负责人</el-menu-item>
        <el-menu-item index="/home-config">首页运营</el-menu-item>
        <el-menu-item index="/settings">系统设置</el-menu-item>
        <component :is="testToolsMenuItem" v-if="testToolsMenuItem" />
        <el-menu-item index="/replacement-reviews">人员顶替审核</el-menu-item>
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
