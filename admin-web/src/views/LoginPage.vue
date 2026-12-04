<script setup>
import { reactive, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { login, getAdminStatus } from "../services/auth";
import { adminSession, clearAdminSession } from "../stores/admin-session";
const router = useRouter(); const route = useRoute(); const loading = ref(false); const form = reactive({ username: "", password: "" });
if (route.query.reason === "forbidden") ElMessage.error("当前账号无管理权限");
async function submit() {
  if (loading.value) return;
  if (!form.username || !form.password) return ElMessage.warning("请输入账号和密码");
  loading.value = true;
  try {
    const user = await login(form.username, form.password);
    const status = user ? await getAdminStatus() : null;
    if (status?.isAdmin !== true) {
      await clearAdminSession();
      ElMessage.error("当前账号无管理权限");
      return;
    }
    Object.assign(adminSession, { checked: true, user, isAdmin: true });
    await router.replace("/");
  } catch (error) {
    await clearAdminSession();
    ElMessage.error(error.message || "登录失败");
  } finally {
    loading.value = false;
  }
}
</script>
<template><main class="login-page"><el-card class="login-card"><div class="login-brand"><span>臻</span><div><h1>臻颜少女管理后台</h1><p>管理员登录</p></div></div><el-form :model="form" label-position="top" @submit.prevent="submit"><el-form-item label="账号"><el-input v-model="form.username" autocomplete="username" placeholder="请输入管理员账号" /></el-form-item><el-form-item label="密码"><el-input v-model="form.password" type="password" show-password autocomplete="current-password" placeholder="请输入密码" /></el-form-item><el-button type="primary" native-type="submit" class="login-button" :loading="loading">登录</el-button></el-form></el-card></main></template>
