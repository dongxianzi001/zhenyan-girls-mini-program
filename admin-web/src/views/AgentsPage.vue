<script setup>
import { computed, onMounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { getAgents } from "../services/agent";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { agentLevelText } from "../utils/agent-level";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const route = useRoute();
const router = useRouter();
const loading = ref(false);
const rows = ref([]);
const total = ref(0);
const periodKey = ref("");
const filters = reactive({ keyword: "", level: "", page: 1, pageSize: 20 });
const levels = ["", "MEMBER", "DISTRICT", "CITY", "PROVINCE"];
const pageDescription = computed(() => periodKey.value ? `查看身份等级、团队业绩和当前季度结算资格（${periodKey.value}）` : "查看身份等级、团队业绩和当前季度结算资格");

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
  loading.value = true;
  try {
    const result = await getAgents({ keyword: filters.keyword.trim(), level: filters.level, page: filters.page, pageSize: filters.pageSize });
    rows.value = result.list || [];
    total.value = result.total || 0;
    periodKey.value = result.periodKey || "";
    await Promise.all(rows.value.map(async (row) => {
      if (!row.avatarUrl) return;
      try { row.avatarPreview = await resolveCloudFileUrl(row.avatarUrl); } catch (error) { row.avatarPreview = ""; }
    }));
  } catch (error) { ElMessage.error(friendlyError(error, "代理数据加载失败，请稍后重试")); } finally { loading.value = false; }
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
    <PageHeader title="代理管理" :description="pageDescription" />
    <div class="toolbar-card"><div class="toolbar">
      <el-input v-model="filters.keyword" class="toolbar__grow" clearable placeholder="搜索昵称或手机号" @keyup.enter="search" />
      <el-select v-model="filters.level" placeholder="全部身份" style="width:150px"><el-option v-for="level in levels" :key="level || 'all'" :label="level ? agentLevelText(level) : '全部身份'" :value="level" /></el-select>
      <div class="toolbar__actions"><el-button type="primary" @click="search">查询</el-button><el-button @click="reset">重置</el-button></div>
    </div></div>
    <div class="section-card" v-loading="loading">
      <el-table v-if="rows.length" :data="rows" row-key="_id" border>
        <el-table-column label="用户" min-width="180"><template #default="{ row }"><div class="user-cell"><el-avatar :src="row.avatarPreview || undefined" @error="row.avatarPreview = ''">{{ avatarText(row) }}</el-avatar><strong>{{ row.nickname || '微信用户' }}</strong></div></template></el-table-column>
        <el-table-column label="手机号" width="125"><template #default="{ row }">{{ row.maskedPhone || '-' }}</template></el-table-column>
        <el-table-column label="身份等级" width="110"><template #default="{ row }"><el-tag type="primary">{{ agentLevelText(row.identityLevel) }}</el-tag></template></el-table-column>
        <el-table-column label="本季度结算等级" width="135"><template #default="{ row }"><el-tag type="info">{{ agentLevelText(row.settlementLevel) }}</el-tag></template></el-table-column>
        <el-table-column label="累计团队业绩" width="145"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.cumulativeTeamPerformanceFen) }}</span></template></el-table-column>
        <el-table-column label="本季度团队业绩" width="150"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.currentQuarterTeamPerformanceFen) }}</span></template></el-table-column>
        <el-table-column prop="qualifiedDirectMemberCount" label="有效直属人数" width="115" />
        <el-table-column prop="directValidOrderCount" label="直属有效订单笔数" width="145" />
        <el-table-column prop="directCityAgentCount" label="直属市代数" width="105" />
        <el-table-column label="晋级时间" width="165"><template #default="{ row }">{{ formatDate(row.identityLevelSince) }}</template></el-table-column>
        <el-table-column label="操作" width="90" fixed="right"><template #default="{ row }"><el-button link type="primary" @click="openDetail(row)">查看详情</el-button></template></el-table-column>
      </el-table>
      <EmptyState v-else :title="filters.keyword || filters.level ? '没有找到符合条件的代理数据' : '暂无代理数据'" description="订单完成后会按规则汇总团队业绩。" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[20, 50, 100]" :total="total" @current-change="() => { persistQuery(); load(); }" @size-change="search" /></div>
    </div>
  </section>
</template>
