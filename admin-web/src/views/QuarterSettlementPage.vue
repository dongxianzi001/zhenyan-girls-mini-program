<script setup>
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { getQuarterSettlementDetail, getQuarterSettlementPeriods, getQuarterSettlements } from "../services/reward";
import { agentLevelText } from "../utils/agent-level";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const periodsLoading = ref(false);
const contentLoading = ref(false);
const periods = ref([]);
const selectedPeriod = ref("");
const settlementRows = ref([]);
const detail = ref(null);
const detailLoading = ref(false);
const drawerOpen = ref(false);

function statusText(value) { return ({ PREVIEW: "未生成", GENERATED: "已生成", SETTLED: "已结算", CANCELLED: "已取消" })[value] || "未知"; }
function statusType(value) { return ({ PREVIEW: "info", GENERATED: "warning", SETTLED: "success", CANCELLED: "info" })[value] || "info"; }
function displayName(user) { return user && user.nickname || "用户资料已不可用"; }
function rateText(rateBps) { return rateBps ? `${rateBps / 100}%` : "-"; }

async function loadPeriods() {
  periodsLoading.value = true;
  try {
    periods.value = await getQuarterSettlementPeriods();
    if (!selectedPeriod.value && periods.value.length) selectedPeriod.value = periods.value[0].periodKey;
  } catch (error) { ElMessage.error(friendlyError(error, "季度列表加载失败，请稍后重试")); }
  finally { periodsLoading.value = false; }
}
async function loadSelectedPeriod() {
  if (!selectedPeriod.value) { settlementRows.value = []; return; }
  contentLoading.value = true;
  try {
    const settlements = await getQuarterSettlements(selectedPeriod.value, { page: 1, pageSize: 100 });
    settlementRows.value = settlements.list || [];
  } catch (error) { ElMessage.error(friendlyError(error, "季度结算数据加载失败，请稍后重试")); }
  finally { contentLoading.value = false; }
}
async function selectPeriod(item) { selectedPeriod.value = item.periodKey; await loadSelectedPeriod(); }
async function openDetail(row) {
  drawerOpen.value = true;
  detail.value = null;
  detailLoading.value = true;
  try { detail.value = await getQuarterSettlementDetail(row._id); }
  catch (error) { ElMessage.error(friendlyError(error, "季度结算详情加载失败，请稍后重试")); drawerOpen.value = false; }
  finally { detailLoading.value = false; }
}

onMounted(async () => { await loadPeriods(); await loadSelectedPeriod(); });
</script>

<template>
  <section class="page-shell quarter-page">
    <PageHeader title="历史季度结算" description="查看旧季度结算记录。REV2 不再生成季度团队奖励。" />
    <el-alert class="section-alert" title="历史记录仅供查询，不能生成或取消季度结算。" type="info" :closable="false" show-icon />
    <div class="quarter-layout">
      <aside class="section-card period-panel" v-loading="periodsLoading"><div class="section-title"><h2>季度列表</h2></div>
        <div v-if="periods.length" class="period-list"><button v-for="item in periods" :key="item.periodKey" type="button" class="period-item" :class="{ active: item.periodKey === selectedPeriod }" @click="selectPeriod(item)"><strong>{{ item.periodKey }}</strong><el-tag :type="statusType(item.status)" size="small">{{ statusText(item.status) }}</el-tag><span>{{ item.generatedAt ? `生成于 ${formatDate(item.generatedAt)}` : item.count ? `${item.count} 条结算记录` : '无结算记录' }}</span></button></div>
        <EmptyState v-else title="暂无季度业绩数据" description="没有可查询的历史季度记录。" />
      </aside>
      <main v-loading="contentLoading" class="quarter-content">
        <template v-if="selectedPeriod">
        <section class="section-card"><div class="section-title"><div><h2>已生成结算</h2><span>展示已保留的历史季度结算。</span></div></div>
          <el-table v-if="settlementRows.length" :data="settlementRows" border @row-click="openDetail"><el-table-column label="用户" min-width="150"><template #default="{ row }"><strong>{{ displayName(row.user) }}</strong></template></el-table-column><el-table-column label="结算等级" width="105"><template #default="{ row }">{{ agentLevelText(row.settlementLevel) }}</template></el-table-column><el-table-column label="最终业绩" width="130"><template #default="{ row }">¥{{ fenToYuan(row.finalPerformanceFen) }}</template></el-table-column><el-table-column label="比例" width="85"><template #default="{ row }">{{ rateText(row.rateBps) }}</template></el-table-column><el-table-column label="奖励金额" width="130"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.amountFen) }}</span></template></el-table-column><el-table-column label="状态" width="100"><template #default="{ row }"><el-tag :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column><el-table-column label="生成时间" width="165"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column><el-table-column label="操作" width="90" fixed="right"><template #default="{ row }"><el-button link type="primary" @click.stop="openDetail(row)">查看详情</el-button></template></el-table-column></el-table>
          <EmptyState v-else title="暂无历史结算记录" description="该季度没有已生成的结算记录。" />
        </section></template>
        <EmptyState v-else title="请选择季度" description="请在左侧选择需要查看的历史季度。" />
      </main>
    </div>
    <el-drawer v-model="drawerOpen" title="季度结算详情" size="520px" destroy-on-close><div v-loading="detailLoading" class="settlement-detail"><template v-if="detail"><div class="settlement-amount"><span>团队季度奖励</span><strong>¥{{ fenToYuan(detail.settlement.amountFen) }}</strong><el-tag :type="statusType(detail.settlement.status)">{{ statusText(detail.settlement.status) }}</el-tag></div><el-descriptions :column="1" border><el-descriptions-item label="结算季度">{{ detail.settlement.periodKey }}</el-descriptions-item><el-descriptions-item label="用户">{{ displayName(detail.user) }}</el-descriptions-item><el-descriptions-item label="身份等级">{{ agentLevelText(detail.settlement.identityLevel) }}</el-descriptions-item><el-descriptions-item label="结算等级">{{ agentLevelText(detail.settlement.settlementLevel) }}</el-descriptions-item><el-descriptions-item label="团队业绩">¥{{ fenToYuan(detail.settlement.teamPerformanceFen) }}</el-descriptions-item><el-descriptions-item label="扣减下级业绩">¥{{ fenToYuan(detail.settlement.excludedDownlinePerformanceFen) }}</el-descriptions-item><el-descriptions-item label="最终业绩">¥{{ fenToYuan(detail.settlement.finalPerformanceFen) }}</el-descriptions-item><el-descriptions-item label="奖励比例">{{ rateText(detail.settlement.rateBps) }}</el-descriptions-item><el-descriptions-item label="对应奖励流水">{{ detail.ledger ? '已生成待结算 TEAM_REWARD 流水' : '未找到奖励流水' }}</el-descriptions-item></el-descriptions></template></div></el-drawer>
  </section>
</template>

<style scoped>
.quarter-layout{display:grid;grid-template-columns:250px minmax(0,1fr);gap:18px}.quarter-content{display:flex;min-width:0;flex-direction:column;gap:18px}.period-panel{align-self:start}.period-list{display:flex;flex-direction:column;gap:8px}.period-item{display:grid;grid-template-columns:1fr auto;gap:6px;padding:12px;border:1px solid var(--ui-border);border-radius:8px;background:var(--ui-surface-muted);color:var(--ui-text);text-align:left;cursor:pointer}.period-item.active{border-color:var(--ui-brand);background:var(--el-color-primary-light-9)}.period-item span{grid-column:1/-1;color:var(--ui-text-secondary);font-size:12px}.settlement-detail{padding:0 4px}.settlement-amount{display:flex;align-items:center;gap:12px;margin-bottom:20px;padding:18px;border-radius:8px;background:var(--ui-surface-muted)}.settlement-amount span{color:var(--ui-text-secondary)}.settlement-amount strong{margin-right:auto;color:var(--ui-brand-dark);font-size:26px}.drawer-actions{margin-top:20px}@media (max-width:1080px){.quarter-layout{grid-template-columns:1fr}.period-panel{align-self:stretch}.period-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr))}}
</style>
