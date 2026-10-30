<script setup>
import { computed, onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { cancelQuarterSettlement, generateQuarterSettlement, getQuarterSettlementDetail, getQuarterSettlementPeriods, getQuarterSettlementPreview, getQuarterSettlements } from "../services/reward";
import { agentLevelText } from "../utils/agent-level";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const periodsLoading = ref(false);
const contentLoading = ref(false);
const generating = ref(false);
const periods = ref([]);
const selectedPeriod = ref("");
const previewRows = ref([]);
const settlementRows = ref([]);
const detail = ref(null);
const detailLoading = ref(false);
const drawerOpen = ref(false);

const selectedPeriodInfo = computed(() => periods.value.find((item) => item.periodKey === selectedPeriod.value));
const canGenerate = computed(() => selectedPeriodInfo.value && selectedPeriodInfo.value.closed);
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
  if (!selectedPeriod.value) { previewRows.value = []; settlementRows.value = []; return; }
  contentLoading.value = true;
  try {
    const [preview, settlements] = await Promise.all([
      getQuarterSettlementPreview(selectedPeriod.value),
      getQuarterSettlements(selectedPeriod.value, { page: 1, pageSize: 100 })
    ]);
    previewRows.value = preview.list || [];
    settlementRows.value = settlements.list || [];
  } catch (error) { ElMessage.error(friendlyError(error, "季度结算数据加载失败，请稍后重试")); }
  finally { contentLoading.value = false; }
}
async function selectPeriod(item) { selectedPeriod.value = item.periodKey; await loadSelectedPeriod(); }
async function generate() {
  if (!canGenerate.value) return;
  try {
    await ElMessageBox.confirm(`将为 ${selectedPeriod.value} 生成团队季度奖励和待结算流水。生成后可查看明细，但本阶段不会计入可申请结算额度。`, "生成季度结算", { type: "warning", confirmButtonText: "确认生成", cancelButtonText: "取消" });
    generating.value = true;
    const result = await generateQuarterSettlement(selectedPeriod.value);
    ElMessage.success(result.generated.length ? `已生成 ${result.generated.length} 条季度结算` : "该季度结算已生成，无需重复操作");
    await loadPeriods();
    await loadSelectedPeriod();
  } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "季度结算生成失败，请稍后重试")); }
  finally { generating.value = false; }
}
async function openDetail(row) {
  drawerOpen.value = true;
  detail.value = null;
  detailLoading.value = true;
  try { detail.value = await getQuarterSettlementDetail(row._id); }
  catch (error) { ElMessage.error(friendlyError(error, "季度结算详情加载失败，请稍后重试")); drawerOpen.value = false; }
  finally { detailLoading.value = false; }
}
async function cancel() {
  if (!detail.value || detail.value.settlement.status !== "GENERATED") return;
  try {
    await ElMessageBox.confirm("取消后会同步取消对应的待结算团队奖励流水，历史记录仍会保留。", "取消季度结算", { type: "warning", confirmButtonText: "确认取消", cancelButtonText: "返回" });
    await cancelQuarterSettlement(detail.value.settlement._id);
    ElMessage.success("季度结算已取消");
    drawerOpen.value = false;
    await loadPeriods();
    await loadSelectedPeriod();
  } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "取消季度结算失败，请稍后重试")); }
}

onMounted(async () => { await loadPeriods(); await loadSelectedPeriod(); });
</script>

<template>
  <section class="page-shell quarter-page">
    <PageHeader title="季度结算" description="基于已归集的季度团队业绩生成团队奖励待结算记录；生成时不会直接计入可申请结算额度。"><template #actions><el-button type="primary" :disabled="!canGenerate" :loading="generating" @click="generate">生成季度结算</el-button></template></PageHeader>
    <el-alert class="section-alert" title="仅可生成已结束季度。上级结算业绩会扣除其伞下最靠近自己的、已具备季度结算资格的下级团队业绩。" type="info" :closable="false" show-icon />
    <div class="quarter-layout">
      <aside class="section-card period-panel" v-loading="periodsLoading"><div class="section-title"><h2>季度列表</h2></div>
        <div v-if="periods.length" class="period-list"><button v-for="item in periods" :key="item.periodKey" type="button" class="period-item" :class="{ active: item.periodKey === selectedPeriod }" @click="selectPeriod(item)"><strong>{{ item.periodKey }}</strong><el-tag :type="statusType(item.status)" size="small">{{ statusText(item.status) }}</el-tag><span>{{ item.generatedAt ? `生成于 ${formatDate(item.generatedAt)}` : item.count ? `${item.count} 条结算记录` : '可预览' }}</span></button></div>
        <EmptyState v-else title="暂无季度业绩数据" description="订单完成并归集业绩后，对应季度会出现在这里。" />
      </aside>
      <main v-loading="contentLoading" class="quarter-content">
        <template v-if="selectedPeriod"><section class="section-card"><div class="section-title"><div><h2>{{ selectedPeriod }} 结算预览</h2><span>预览仅使用季度聚合数据，不会写入奖励流水。</span></div><el-tag :type="selectedPeriodInfo && selectedPeriodInfo.closed ? 'success' : 'info'">{{ selectedPeriodInfo && selectedPeriodInfo.closed ? '季度已结束' : '季度进行中' }}</el-tag></div>
          <el-table v-if="previewRows.length" :data="previewRows" border><el-table-column label="用户" min-width="145"><template #default="{ row }"><strong>{{ displayName(row.user) }}</strong></template></el-table-column><el-table-column label="身份等级" width="105"><template #default="{ row }">{{ agentLevelText(row.identityLevel) }}</template></el-table-column><el-table-column label="结算等级" width="105"><template #default="{ row }"><el-tag type="primary">{{ agentLevelText(row.settlementLevel) }}</el-tag></template></el-table-column><el-table-column label="团队业绩" width="125"><template #default="{ row }">¥{{ fenToYuan(row.teamPerformanceFen) }}</template></el-table-column><el-table-column label="扣减业绩" width="125"><template #default="{ row }">¥{{ fenToYuan(row.excludedDownlinePerformanceFen) }}</template></el-table-column><el-table-column label="最终业绩" width="125"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.finalPerformanceFen) }}</span></template></el-table-column><el-table-column label="比例" width="80"><template #default="{ row }">{{ rateText(row.rateBps) }}</template></el-table-column><el-table-column label="预计奖励" width="130"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.amountFen) }}</span></template></el-table-column></el-table>
          <EmptyState v-else title="本季度暂无符合结算资格的代理" description="结算等级达到区代及以上时才会出现在预览中。" />
        </section>
        <section class="section-card"><div class="section-title"><div><h2>已生成结算</h2><span>生成后会同步创建 TEAM_REWARD 待结算流水。</span></div></div>
          <el-table v-if="settlementRows.length" :data="settlementRows" border @row-click="openDetail"><el-table-column label="用户" min-width="150"><template #default="{ row }"><strong>{{ displayName(row.user) }}</strong></template></el-table-column><el-table-column label="结算等级" width="105"><template #default="{ row }">{{ agentLevelText(row.settlementLevel) }}</template></el-table-column><el-table-column label="最终业绩" width="130"><template #default="{ row }">¥{{ fenToYuan(row.finalPerformanceFen) }}</template></el-table-column><el-table-column label="比例" width="85"><template #default="{ row }">{{ rateText(row.rateBps) }}</template></el-table-column><el-table-column label="奖励金额" width="130"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.amountFen) }}</span></template></el-table-column><el-table-column label="状态" width="100"><template #default="{ row }"><el-tag :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column><el-table-column label="生成时间" width="165"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column><el-table-column label="操作" width="90" fixed="right"><template #default="{ row }"><el-button link type="primary" @click.stop="openDetail(row)">查看详情</el-button></template></el-table-column></el-table>
          <EmptyState v-else title="尚未生成结算" description="确认预览无误后，可为已结束季度生成待结算奖励流水。" />
        </section></template>
        <EmptyState v-else title="请选择季度" description="季度业绩数据出现后，可在左侧选择需要查看的季度。" />
      </main>
    </div>
    <el-drawer v-model="drawerOpen" title="季度结算详情" size="520px" destroy-on-close><div v-loading="detailLoading" class="settlement-detail"><template v-if="detail"><div class="settlement-amount"><span>团队季度奖励</span><strong>¥{{ fenToYuan(detail.settlement.amountFen) }}</strong><el-tag :type="statusType(detail.settlement.status)">{{ statusText(detail.settlement.status) }}</el-tag></div><el-descriptions :column="1" border><el-descriptions-item label="结算季度">{{ detail.settlement.periodKey }}</el-descriptions-item><el-descriptions-item label="用户">{{ displayName(detail.user) }}</el-descriptions-item><el-descriptions-item label="身份等级">{{ agentLevelText(detail.settlement.identityLevel) }}</el-descriptions-item><el-descriptions-item label="结算等级">{{ agentLevelText(detail.settlement.settlementLevel) }}</el-descriptions-item><el-descriptions-item label="团队业绩">¥{{ fenToYuan(detail.settlement.teamPerformanceFen) }}</el-descriptions-item><el-descriptions-item label="扣减下级业绩">¥{{ fenToYuan(detail.settlement.excludedDownlinePerformanceFen) }}</el-descriptions-item><el-descriptions-item label="最终业绩">¥{{ fenToYuan(detail.settlement.finalPerformanceFen) }}</el-descriptions-item><el-descriptions-item label="奖励比例">{{ rateText(detail.settlement.rateBps) }}</el-descriptions-item><el-descriptions-item label="对应奖励流水">{{ detail.ledger ? '已生成待结算 TEAM_REWARD 流水' : '未找到奖励流水' }}</el-descriptions-item></el-descriptions><div v-if="detail.settlement.status === 'GENERATED'" class="drawer-actions"><el-button type="danger" plain @click="cancel">取消本次结算</el-button></div></template></div></el-drawer>
  </section>
</template>

<style scoped>
.quarter-layout{display:grid;grid-template-columns:250px minmax(0,1fr);gap:18px}.quarter-content{display:flex;min-width:0;flex-direction:column;gap:18px}.period-panel{align-self:start}.period-list{display:flex;flex-direction:column;gap:8px}.period-item{display:grid;grid-template-columns:1fr auto;gap:6px;padding:12px;border:1px solid var(--ui-border);border-radius:8px;background:var(--ui-surface-muted);color:var(--ui-text);text-align:left;cursor:pointer}.period-item.active{border-color:var(--ui-brand);background:var(--el-color-primary-light-9)}.period-item span{grid-column:1/-1;color:var(--ui-text-secondary);font-size:12px}.settlement-detail{padding:0 4px}.settlement-amount{display:flex;align-items:center;gap:12px;margin-bottom:20px;padding:18px;border-radius:8px;background:var(--ui-surface-muted)}.settlement-amount span{color:var(--ui-text-secondary)}.settlement-amount strong{margin-right:auto;color:var(--ui-brand-dark);font-size:26px}.drawer-actions{margin-top:20px}@media (max-width:1080px){.quarter-layout{grid-template-columns:1fr}.period-panel{align-self:stretch}.period-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr))}}
</style>
