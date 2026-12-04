<script setup>
import { onMounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { getV3Agents } from "../services/agent";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { agentLevelText } from "../utils/agent-level";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";
import { adminEnvironment } from "../config/environment";

const formal = adminEnvironment.environmentName === "production";
const route = useRoute();
const router = useRouter();
const loading = ref(false);
const loadError = ref(false);
const rows = ref([]);
const total = ref(0);
const filters = reactive({ keyword: "", level: "", page: 1, pageSize: 20 });
const levels = ["", "MEMBER", "DISTRICT", "CITY", "PROVINCE"];
let loadRevision = 0;

function loadQuery() {
  filters.keyword = String(route.query.keyword || "");
  filters.level = String(route.query.level || "");
  filters.page = Number(route.query.page) > 0 ? Number(route.query.page) : 1;
}
function persistQuery() {
  const query = {};
  if (filters.keyword.trim()) query.keyword = filters.keyword.trim();
  if (filters.level) query.level = filters.level;
  if (filters.page > 1) query.page = String(filters.page);
  router.replace({ path: "/agents", query });
}
async function load() {
  const revision = ++loadRevision;
  const query = { keyword: filters.keyword.trim(), level: filters.level, page: filters.page, pageSize: filters.pageSize };
  loading.value = true;
  loadError.value = false;
  rows.value = []; total.value = 0;
  try {
    const result = await getV3Agents(query);
    if (formal && result?.formalV3 !== true) throw new Error("正式代理查询服务尚未就绪");
    const list = result.list || [];
    if (revision !== loadRevision) return;
    rows.value = list;
    total.value = result.total || 0;
    rows.value.forEach((row) => {
      if (!row.avatarUrl) return;
      resolveCloudFileUrl(row.avatarUrl).then((url) => {
        if (revision === loadRevision) row.avatarPreview = url;
      }).catch(() => { if (revision === loadRevision) row.avatarPreview = ""; });
    });
  } catch (error) {
    if (revision !== loadRevision) return;
    rows.value = []; total.value = 0; loadError.value = true;
    ElMessage.error(friendlyError(error, "代理数据加载失败，请稍后重试"));
  } finally { if (revision === loadRevision) loading.value = false; }
}
function search() { filters.page = 1; persistQuery(); load(); }
function reset() { Object.assign(filters, { keyword: "", level: "", page: 1 }); router.replace({ path: "/agents" }); load(); }
function openDetail(row) { router.push({ path: "/agents/" + row._id, query: route.query }); }
function avatarText(row) { return String(row.nickname || "微信用户").slice(0, 1); }
watch(() => route.query, () => { loadQuery(); load(); }, { deep: true });
onMounted(() => { loadQuery(); load(); });
</script>

<template>
  <section class="page-shell">
    <PageHeader title="代理管理" description="查看会员等级和已处理的终身累计业绩。">
      <template #actions><el-button @click="router.push('/monthly-promotions')">月度晋级记录</el-button></template>
    </PageHeader>
    <div class="toolbar-card"><div class="toolbar">
      <el-input v-model="filters.keyword" class="toolbar__grow" clearable placeholder="搜索昵称或手机号" @keyup.enter="search" />
      <el-select v-model="filters.level" placeholder="全部身份" style="width:150px"><el-option v-for="level in levels" :key="level || 'all'" :label="level ? agentLevelText(level) : '全部身份'" :value="level" /></el-select>
      <div class="toolbar__actions"><el-button type="primary" @click="search">查询</el-button><el-button @click="reset">重置</el-button></div>
    </div></div>
    <div class="section-card" v-loading="loading">
      <div v-if="loadError">代理数据加载失败，<el-button link type="primary" @click="load">重试</el-button></div>
      <el-table v-else-if="rows.length" :data="rows" row-key="_id" border>
        <el-table-column label="用户" min-width="180"><template #default="{ row }"><div class="user-cell"><el-avatar :src="row.avatarPreview || undefined" @error="row.avatarPreview = ''">{{ avatarText(row) }}</el-avatar><strong>{{ row.nickname || '微信用户' }}</strong></div></template></el-table-column>
        <el-table-column label="手机号" width="125"><template #default="{ row }">{{ row.maskedPhone || '-' }}</template></el-table-column>
        <el-table-column label="身份等级" width="110"><template #default="{ row }"><el-tag type="primary">{{ agentLevelText(row.identityLevel) }}</el-tag></template></el-table-column>
        <el-table-column label="终身累计业绩 L" width="160"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.lifetimePerformanceFen) }}</span></template></el-table-column>
        <el-table-column label="晋级时间" width="165"><template #default="{ row }">{{ formatDate(row.identityLevelSince) }}</template></el-table-column>
        <el-table-column label="操作" width="90" fixed="right"><template #default="{ row }"><el-button link type="primary" :disabled="row.syntheticTestMember" @click="openDetail(row)">查看详情</el-button></template></el-table-column>
      </el-table>
      <EmptyState v-else :title="filters.keyword || filters.level ? '没有找到符合条件的 V3 会员' : '暂无 V3 会员'" description="V3 会员资料将在注册后显示。" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[20, 50, 100]" :total="total" @current-change="() => { persistQuery(); load(); }" @size-change="search" /></div>
    </div>
  </section>
</template>
