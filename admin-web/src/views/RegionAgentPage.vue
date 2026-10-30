<script setup>
import { onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { getRegionAgents } from "../services/reward";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const loading = ref(false);
const rows = ref([]);
const total = ref(0);
const filters = reactive({ regionLevel: "", status: "", page: 1, pageSize: 20 });
const levels = [{ value: "", label: "全部区域级别" }, { value: "PROVINCE", label: "省级负责人" }, { value: "CITY", label: "市级负责人" }];
const statuses = [{ value: "", label: "全部状态" }, { value: "ACTIVE", label: "历史有效" }, { value: "INACTIVE", label: "已停用" }];
function levelText(value) { return value === "CITY" ? "市级负责人" : "省级负责人"; }
function regionText(row) { return row.regionLevel === "CITY" ? `${row.provinceCode} ${row.cityCode}` : row.provinceCode; }
function displayName(row) { return row.user && row.user.nickname || "用户资料不可用"; }
async function load() {
  loading.value = true;
  try {
    const result = await getRegionAgents({ ...filters });
    rows.value = result.list || [];
    total.value = result.total || 0;
  } catch (error) { ElMessage.error(friendlyError(error, "历史区域负责人加载失败")); }
  finally { loading.value = false; }
}
function search() { filters.page = 1; load(); }
function reset() { Object.assign(filters, { regionLevel: "", status: "", page: 1 }); load(); }
onMounted(load);
</script>

<template>
  <section class="page-shell">
    <PageHeader title="历史区域负责人" description="仅用于 V1 地理区域奖励查询与审计，不影响 V2.1 团队伞下奖励。" />
    <el-alert class="section-alert" title="V2.1 新订单不再按收货地址匹配区域负责人。本页面为只读历史审计入口。" type="warning" :closable="false" show-icon />
    <div class="toolbar-card"><div class="toolbar">
      <el-select v-model="filters.regionLevel" placeholder="全部区域级别" style="width: 150px"><el-option v-for="item in levels" :key="item.value || 'all'" :label="item.label" :value="item.value" /></el-select>
      <el-select v-model="filters.status" placeholder="全部状态" style="width: 130px"><el-option v-for="item in statuses" :key="item.value || 'all'" :label="item.label" :value="item.value" /></el-select>
      <div class="toolbar__actions"><el-button type="primary" @click="search">查询</el-button><el-button @click="reset">重置</el-button></div>
    </div></div>
    <div class="section-card" v-loading="loading">
      <el-table v-if="rows.length" :data="rows" row-key="_id" border>
        <el-table-column label="区域级别" width="130"><template #default="{ row }"><el-tag :type="row.regionLevel === 'CITY' ? 'primary' : 'warning'">{{ levelText(row.regionLevel) }}</el-tag></template></el-table-column>
        <el-table-column label="区域" min-width="180"><template #default="{ row }"><strong>{{ regionText(row) }}</strong></template></el-table-column>
        <el-table-column label="历史负责人" min-width="180"><template #default="{ row }"><strong>{{ displayName(row) }}</strong><div v-if="row.user && row.user.maskedPhone" class="muted">{{ row.user.maskedPhone }}</div></template></el-table-column>
        <el-table-column label="状态" width="110"><template #default="{ row }"><el-tag :type="row.status === 'ACTIVE' ? 'success' : 'info'">{{ row.status === 'ACTIVE' ? '历史有效' : '已停用' }}</el-tag></template></el-table-column>
        <el-table-column label="记录时间" width="170"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
      </el-table>
      <EmptyState v-else title="暂无历史区域负责人" description="该数据仅保留用于 V1 历史区域奖励审计。" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[20, 50, 100]" :total="total" @current-change="load" @size-change="search" /></div>
    </div>
  </section>
</template>
