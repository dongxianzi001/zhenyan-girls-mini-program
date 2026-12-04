<script setup>
import { onMounted, reactive, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { getUsers } from "../services/user";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";
import { adminEnvironment } from "../config/environment";

const formal = adminEnvironment.environmentName === "production";
const router = useRouter();
const route = useRoute();
const loading = ref(false);
const loadError = ref("");
const rows = ref([]);
const total = ref(0);
const filters = reactive({ keyword: "", referrerUserId: "", page: 1, pageSize: 20 });

function displayName(row) { return row.nickname || "微信用户"; }
function avatarText(row) { return displayName(row).slice(0, 1); }
function loadQuery() { filters.keyword = String(route.query.keyword || ""); filters.referrerUserId = String(route.query.referrerUserId || ""); filters.page = Number(route.query.page) > 0 ? Number(route.query.page) : 1; }
function persistFilters() { const query = {}; if (filters.keyword.trim()) query.keyword = filters.keyword.trim(); if (filters.referrerUserId) query.referrerUserId = filters.referrerUserId; if (filters.page > 1) query.page = String(filters.page); router.replace({ path: "/users", query }); }
let loadRevision = 0;
async function load() {
  const revision = ++loadRevision;
  loading.value = true;
  loadError.value = "";
  try {
    const result = await getUsers({ keyword: filters.keyword.trim(), referrerUserId: filters.referrerUserId, page: filters.page, pageSize: filters.pageSize });
    if (formal && result?.formalUsers !== true) throw new Error("正式用户查询服务尚未就绪");
    const nextRows = result.list || [];
    if (revision !== loadRevision) return;
    rows.value = nextRows;
    total.value = result.total || 0;
    rows.value.forEach((row) => {
      if (!row.avatarUrl) return;
      resolveCloudFileUrl(row.avatarUrl).then((url) => {
        if (revision === loadRevision) row.avatarPreview = url;
      }).catch(() => { if (revision === loadRevision) row.avatarPreview = ""; });
    });
  } catch (error) {
    if (revision !== loadRevision) return;
    rows.value = [];
    total.value = 0;
    loadError.value = friendlyError(error, "用户加载失败，请稍后重试");
  } finally { if (revision === loadRevision) loading.value = false; }
}
function query() { if (filters.referrerUserId && filters.keyword.trim()) filters.referrerUserId = ""; filters.page = 1; persistFilters(); load(); }
function reset() { Object.assign(filters, { keyword: "", referrerUserId: "", page: 1 }); router.replace({ path: "/users" }); load(); }
function openDetail(row) { router.push({ path: "/users/" + row._id, query: { keyword: filters.keyword || undefined, referrerUserId: filters.referrerUserId || undefined, page: filters.page > 1 ? String(filters.page) : undefined } }); }
onMounted(() => { loadQuery(); load(); });
</script>

<template>
  <section class="page-shell">
    <PageHeader title="用户管理" :description="filters.referrerUserId ? '当前显示旧系统的直属推荐成员。' : formal ? '查询用户基础资料、订单概况和运营备注。' : '查看商城用户的基础资料、订单概况、收货地址和运营备注。'" />
    <el-alert v-if="filters.referrerUserId" class="section-alert" title="历史直属推荐成员" description="此列表来自旧系统推荐关系，不代表 V3 推荐关系。输入搜索条件后会返回全部用户搜索。" type="info" :closable="false" />
    <div class="toolbar-card"><div class="toolbar"><el-input v-model="filters.keyword" class="toolbar__grow" clearable placeholder="搜索昵称或手机号" @keyup.enter="query" /><div class="toolbar__actions"><el-button type="primary" @click="query">查询</el-button><el-button @click="reset">重置</el-button></div></div></div>
    <div class="section-card" v-loading="loading">
      <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" show-icon><el-button link @click="load">重试</el-button></el-alert>
      <el-table v-else-if="rows.length" :data="rows" row-key="_id" border>
        <el-table-column label="用户" min-width="190"><template #default="{ row }"><div class="user-cell"><el-avatar :src="row.avatarPreview || undefined" @error="row.avatarPreview = ''">{{ avatarText(row) }}</el-avatar><div><strong>{{ displayName(row) }}</strong><div class="muted">{{ row.adminRemark ? '已添加运营备注' : '暂无运营备注' }}</div></div></div></template></el-table-column>
        <el-table-column label="手机号" width="130"><template #default="{ row }">{{ row.maskedPhone || '-' }}</template></el-table-column>
        <el-table-column label="注册时间" width="155"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
        <el-table-column label="最近登录" width="155"><template #default="{ row }">{{ formatDate(row.lastLoginAt) }}</template></el-table-column>
        <el-table-column v-if="!formal" prop="addressCount" label="地址数" width="80" />
        <el-table-column prop="orderCount" label="订单数" width="80" />
        <el-table-column label="最近下单" width="155"><template #default="{ row }">{{ formatDate(row.lastOrderAt) }}</template></el-table-column>
        <el-table-column label="运营备注" min-width="180"><template #default="{ row }"><span class="remark-preview">{{ row.adminRemark || '-' }}</span></template></el-table-column>
        <el-table-column label="操作" width="90" fixed="right"><template #default="{ row }"><el-button link type="primary" @click="openDetail(row)">查看详情</el-button></template></el-table-column>
      </el-table>
      <EmptyState v-else :title="filters.keyword ? '没有找到符合条件的用户' : '暂无用户'" :description="filters.keyword ? '请调整搜索关键词后重试。' : '用户首次进入小程序后会自动创建资料。'" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[20, 50, 100]" :total="total" @current-change="() => { persistFilters(); load(); }" @size-change="query" /></div>
    </div>
  </section>
</template>
