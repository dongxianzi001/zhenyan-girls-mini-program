<script setup>
import { prepareNationalSources } from "../services/reward";
import { computed, onMounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import MonthlyWalletPosting from "../components/MonthlyWalletPosting.vue";
import EmptyState from "../components/EmptyState.vue";
import { exportRewardLedgers, getRewardLedgerDetail, getRewardLedgers, previewFormalNationalMonth, previewV3NationalSimulation } from "../services/reward";
import { downloadCsv } from "../utils/csv";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";
import { adminEnvironment } from "../config/environment";

const formal = adminEnvironment.environmentName === "production";
const route = useRoute();
const router = useRouter();
const loading = ref(false);
const loadError = ref("");
const detailLoading = ref(false);
const rows = ref([]);
const total = ref(0);
const detail = ref(null);
const drawerOpen = ref(false);
const nationalMonth = ref("");
const nationalPreview = ref(null);
const nationalLoading = ref(false);
const nationalError = ref("");
const nationalSourceOpen = ref(false);
const nationalSourceMember = ref("");
const nationalSourcePage = ref(1), formalSourceRows = ref([]), formalSourceTotal = ref(0);
let sourceRevision = 0;
const nationalMode = computed(() => formal || route.query.national === "1");
const nationalSources = computed(() => (nationalPreview.value?.sources || [])
  .filter((row) => !nationalSourceMember.value || row.marketMemberIds.includes(nationalSourceMember.value)));
const visibleNationalSources = computed(() => formal ? formalSourceRows.value : nationalSources.value.slice((nationalSourcePage.value - 1) * 20, nationalSourcePage.value * 20));
const nationalMemberMetrics = computed(() => new Map((nationalPreview.value?.members || []).map((row) => [row.memberId, row])));
const nationalErrors = {
  V3_N_MONTH_NOT_ENDED: "该自然月尚未结束，关账后可以预览。",
  V3_FORMAL_N_MONTH_NOT_FENCED: "该月份尚未完成收货关账，暂无法核算。",
  V3_N_MONTH_NOT_FENCED: "该月份尚未完成收货关账，暂无法核算。",
  V3_FORMAL_N_MARKET_PENDING: "该期仍有订单业绩来源待处理。"
};
let nationalRevision = 0;
watch(nationalMonth, () => { nationalRevision++; nationalPreview.value = null; nationalLoading.value = false; nationalError.value = ""; nationalSourceOpen.value = false; });
const filters = reactive({ rewardType: "", status: "", dates: [], page: 1, pageSize: 20 });

const rewardTypes = [
  { value: "", label: "全部奖励类型" },
  { value: "DIRECT_REWARD", label: "直属奖励" },
  { value: "TEAM_REWARD", label: "团队季度奖励" },
  { value: "CITY_UMBRELLA_REWARD", label: "市代伞下奖" },
  { value: "PROVINCE_UMBRELLA_REWARD", label: "省代伞下奖" },
  { value: "CITY_REWARD", label: "历史市级区域奖" },
  { value: "PROVINCE_REWARD", label: "历史省级区域奖" }
];
const statuses = [
  { value: "", label: "全部状态" },
  { value: "PENDING", label: "待结算" },
  { value: "SETTLED", label: "已结算" },
  { value: "CANCELLED", label: "已取消" }
];
const currentLedger = computed(() => detail.value && detail.value.ledger);
const currentRule = computed(() => currentLedger.value && currentLedger.value.ruleSnapshot || {});
const currentRegion = computed(() => currentLedger.value && currentLedger.value.regionSnapshot || null);

function typeText(value) { return (rewardTypes.find((item) => item.value === value) || {}).label || "未知奖励"; }
function statusText(value) { return (statuses.find((item) => item.value === value) || {}).label || "未知状态"; }
function statusType(value) { return ({ PENDING: "warning", SETTLED: "success", CANCELLED: "info" })[value] || "info"; }
function typeTag(value) { return ({ DIRECT_REWARD: "primary", TEAM_REWARD: "danger", CITY_REWARD: "info", PROVINCE_REWARD: "info", CITY_UMBRELLA_REWARD: "success", PROVINCE_UMBRELLA_REWARD: "warning" })[value] || "info"; }
function displayName(user) { return user && user.nickname || "用户资料已不可用"; }
function regionText(region) { if (!region) return "-"; return region.regionLevel === "CITY" ? `${region.provinceCode || "-"} ${region.cityCode || "-"}` : `${region.provinceCode || "-"}`; }

function loadQuery() {
  filters.rewardType = String(route.query.rewardType || "");
  filters.status = String(route.query.status || "");
  filters.dates = route.query.startDate && route.query.endDate ? [String(route.query.startDate), String(route.query.endDate)] : [];
  filters.page = Number(route.query.page) > 0 ? Number(route.query.page) : 1;
}
function persistQuery() {
  const query = {};
  if (filters.rewardType) query.rewardType = filters.rewardType;
  if (filters.status) query.status = filters.status;
  if (filters.dates && filters.dates.length === 2) { query.startDate = filters.dates[0]; query.endDate = filters.dates[1]; }
  if (filters.page > 1) query.page = String(filters.page);
  router.replace({ path: "/reward-center", query });
}
let loadRevision = 0;
let detailRevision = 0;
async function load() {
  if (formal) return;
  const revision = ++loadRevision;
  loading.value = true;
  loadError.value = "";
  try {
    const result = await getRewardLedgers({ rewardType: filters.rewardType, status: filters.status, startDate: filters.dates[0] || "", endDate: filters.dates[1] || "", page: filters.page, pageSize: filters.pageSize });
    if (revision !== loadRevision) return;
    rows.value = result.list || [];
    total.value = result.total || 0;
  } catch (error) {
    if (revision !== loadRevision) return;
    rows.value = [];
    total.value = 0;
    loadError.value = friendlyError(error, "奖励流水加载失败，请稍后重试");
  } finally { if (revision === loadRevision) loading.value = false; }
}
async function previewNational() {
  const month = nationalMonth.value;
  if (!nationalMode.value || !month || nationalLoading.value) return;
  const revision = ++nationalRevision;
  nationalPreview.value = null;
  nationalError.value = "";
  nationalSourceOpen.value = false;
  nationalLoading.value = true;
  try {
    if (formal) await prepareNationalSources(month, () => revision === nationalRevision);
    if (revision !== nationalRevision) return;
    const preview = formal ? previewFormalNationalMonth : previewV3NationalSimulation;
    const result = await preview(month, !formal);
    if (revision !== nationalRevision) return;
    if (result?.month !== month || result.domain !== "V3" || result.fundDomain !== (formal ? "FORMAL" : "TEST_SIMULATION")
      || result.isTestData !== !formal || (formal && result.status !== "PREVIEW_ONLY") || !Array.isArray(result.allocations)
      || !Number.isSafeInteger(result.eventCount) || result.eventCount < 0
      || (!formal && (!Array.isArray(result.sources) || result.sources.length !== result.eventCount))) throw new Error("核算结果无效");
    nationalPreview.value = result;
  } catch (error) {
    if (revision === nationalRevision) {
      nationalError.value = nationalErrors[error?.code] || (["TEST_ENVIRONMENT_REQUIRED", "INVALID_REQUEST", "FORMAL_ENVIRONMENT_REQUIRED"].includes(error?.code)
        ? "双池核算服务未启用。" : friendlyError(error, "双池核算失败，请核对收货关账及等级状态"));
    }
  } finally {
    if (revision === nationalRevision) nationalLoading.value = false;
  }
}
function showNationalSources(memberId = "") {
  nationalSourceMember.value = memberId;
  nationalSourcePage.value = 1;
  nationalSourceOpen.value = true;
  if (formal) { formalSourceTotal.value = 0; loadSourcePage(1); }
}
async function loadSourcePage(page) {
  nationalSourcePage.value = page;
  if (!formal) return;
  const revision = ++sourceRevision, snapshot = nationalPreview.value;
  formalSourceRows.value = [];
  try {
    const result = await previewFormalNationalMonth(snapshot.month, true, page, nationalSourceMember.value);
    if (revision !== sourceRevision || snapshot !== nationalPreview.value) return;
    if (result.snapshotDigest !== snapshot.snapshotDigest || result.fundDomain !== "FORMAL" || result.isTestData !== false ||
        !Number.isSafeInteger(result.sourceTotal) || !Array.isArray(result.sources) ||
        result.sources.length !== Math.max(0,Math.min(20,result.sourceTotal - (page-1)*20))) throw new Error("来源页与结算快照不符");
    formalSourceTotal.value = result.sourceTotal;
    formalSourceRows.value = result.sources;
  } catch (error) {
    if (revision === sourceRevision && snapshot === nationalPreview.value) ElMessage.error(friendlyError(error,"订单来源读取失败"));
  }
}
function search() { filters.page = 1; persistQuery(); load(); }
function reset() { Object.assign(filters, { rewardType: "", status: "", dates: [], page: 1 }); router.replace({ path: "/reward-center" }); load(); }
async function openDetail(row) {
  const revision = ++detailRevision;
  drawerOpen.value = true;
  detail.value = null;
  detailLoading.value = true;
  try { const result = await getRewardLedgerDetail(row._id); if (revision === detailRevision) detail.value = result; }
  catch (error) { if (revision === detailRevision) { ElMessage.error(friendlyError(error, "奖励详情加载失败，请稍后重试")); drawerOpen.value = false; } }
  finally { if (revision === detailRevision) detailLoading.value = false; }
}
async function exportCsv() {
  try {
    const result = await exportRewardLedgers({ rewardType: filters.rewardType, status: filters.status, startDate: filters.dates[0] || "", endDate: filters.dates[1] || "" });
    downloadCsv("奖励流水.csv", [
      { label: "订单号", value: (row) => row.sourceOrderNo }, { label: "用户", value: (row) => displayName(row.user) }, { label: "奖励类型", value: (row) => typeText(row.rewardType) }, { label: "金额(元)", value: (row) => fenToYuan(row.amountFen) }, { label: "状态", value: (row) => statusText(row.status) }, { label: "产生时间", value: (row) => formatDate(row.createdAt) }, { label: "说明", value: (row) => row.description }
    ], result.list || []);
    if (result.limited) ElMessage.warning("导出结果达到5000条上限，请缩小筛选范围"); else ElMessage.success("奖励流水已导出");
  } catch (error) { ElMessage.error(friendlyError(error, "奖励流水导出失败，请稍后重试")); }
}

watch(() => route.query, () => { loadQuery(); load(); }, { deep: true });
onMounted(() => { loadQuery(); load(); });
</script>

<template>
  <section class="page-shell">
    <PageHeader :title="nationalMode ? '全国双池核算' : '历史奖励流水'"
      :description="nationalMode ? '按已关账的收货月份预览全国双池分配金额。' : '查询和导出旧系统的历史奖励记录。'">
      <template #actions>
        <el-button v-if="!formal && !nationalMode" @click="router.push({ query: { national: '1' } })">双池预览</el-button>
        <el-button v-if="!formal && nationalMode" @click="router.push('/reward-center')">返回奖励中心</el-button>
        <el-button v-if="!formal && !nationalMode" @click="router.push('/reward-records')">V3 奖励明细</el-button>
      </template>
    </PageHeader>
    <div v-if="nationalMode" class="section-card">
      <p v-if="!formal">TEST 模拟核算</p>
      <el-date-picker v-model="nationalMonth" type="month" value-format="YYYY-MM" placeholder="选择收货月份" />
      <el-button type="primary" :loading="nationalLoading" :disabled="!nationalMonth" @click="previewNational">预览核算</el-button>
      <el-alert v-if="nationalError" :title="nationalError" type="error" show-icon :closable="false" />
      <template v-if="nationalPreview">
        <el-descriptions :column="2" border>
          <el-descriptions-item label="结算周期">{{ nationalPreview.month }} 自然月（北京时间）</el-descriptions-item>
          <el-descriptions-item label="合格订单">{{ nationalPreview.eventCount }} 笔 <el-button v-if="nationalPreview.eventCount" link type="primary" @click="showNationalSources()">查看来源</el-button></el-descriptions-item>
          <el-descriptions-item label="全国有效销售额">¥{{ fenToYuan(nationalPreview.salesFen) }}</el-descriptions-item>
          <el-descriptions-item label="参与会员">{{ nationalPreview.allocations.length }} 人</el-descriptions-item>
          <el-descriptions-item label="A 池预算">¥{{ fenToYuan(nationalPreview.poolAFen) }}</el-descriptions-item>
          <el-descriptions-item label="B 池预算">¥{{ fenToYuan(nationalPreview.poolBFen) }}</el-descriptions-item>
          <el-descriptions-item label="A 池未分配">¥{{ fenToYuan(nationalPreview.unallocatedAFen) }}</el-descriptions-item>
          <el-descriptions-item label="B 池未分配">¥{{ fenToYuan(nationalPreview.unallocatedBFen) }}</el-descriptions-item>
          <el-descriptions-item label="核算状态">预览完成</el-descriptions-item>
        </el-descriptions>
        <el-table v-if="nationalPreview.allocations.length" :data="nationalPreview.allocations" max-height="450" row-key="memberId">
          <el-table-column label="会员" min-width="170"><template #default="{ row }"><router-link :to="'/users/' + encodeURIComponent(row.memberId.slice('V3_MEMBER:'.length))">{{ row.memberId }}</router-link></template></el-table-column>
          <el-table-column label="独立月业绩"><template #default="{ row }">¥{{ fenToYuan(nationalMemberMetrics.get(row.memberId)?.monthlyPerformanceFen) }}</template></el-table-column>
          <el-table-column label="A 池"><template #default="{ row }">¥{{ fenToYuan(row.poolAFen) }}</template></el-table-column>
          <el-table-column label="B 池"><template #default="{ row }">¥{{ fenToYuan(row.poolBFen) }}</template></el-table-column>
          <el-table-column label="合计"><template #default="{ row }">¥{{ fenToYuan(row.totalFen) }}</template></el-table-column>
          <el-table-column label="来源" width="105"><template #default="{ row }"><el-button link type="primary" @click="showNationalSources(row.memberId)">业绩订单</el-button></template></el-table-column>
        </el-table>
        <EmptyState v-else title="本月无人达标" />
      </template>
      <MonthlyWalletPosting v-if="formal" :month="nationalMonth" />
      <el-dialog v-model="nationalSourceOpen" :title="nationalSourceMember ? '会员独立月业绩来源' : '全国有效订单来源'" width="660px">
        <el-table :data="visibleNationalSources" row-key="orderId">
          <el-table-column label="订单" min-width="170"><template #default="{ row }"><router-link :to="'/orders/' + encodeURIComponent(row.orderId)">{{ row.orderId }}</router-link></template></el-table-column>
          <el-table-column label="收货时间" width="165"><template #default="{ row }">{{ formatDate(row.receivedAt) }}</template></el-table-column>
          <el-table-column label="合格金额" width="125"><template #default="{ row }">¥{{ fenToYuan(row.amountFen) }}</template></el-table-column>
        </el-table>
        <el-pagination v-if="(formal ? formalSourceTotal : nationalSources.length) > 20" :current-page="nationalSourcePage" @current-change="loadSourcePage" :total="formal ? formalSourceTotal : nationalSources.length" :page-size="20" layout="prev, pager, next" />
      </el-dialog>
    </div>
    <template v-else>
    <div class="toolbar-card"><div class="toolbar">
      <el-select v-model="filters.rewardType" placeholder="全部奖励类型" style="width: 150px"><el-option v-for="item in rewardTypes" :key="item.value || 'all'" :label="item.label" :value="item.value" /></el-select>
      <el-select v-model="filters.status" placeholder="全部状态" style="width: 130px"><el-option v-for="item in statuses" :key="item.value || 'all'" :label="item.label" :value="item.value" /></el-select>
      <el-date-picker v-model="filters.dates" type="daterange" value-format="YYYY-MM-DD" range-separator="至" start-placeholder="开始日期" end-placeholder="结束日期" style="width: 280px" />
      <div class="toolbar__actions"><el-button type="primary" @click="search">查询</el-button><el-button @click="reset">重置</el-button><el-button @click="exportCsv">导出CSV</el-button></div>
    </div></div>
    <div class="section-card" v-loading="loading">
      <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" show-icon><el-button link @click="load">重试</el-button></el-alert>
      <el-table v-else-if="rows.length" :data="rows" row-key="_id" border @row-click="openDetail">
        <el-table-column prop="sourceOrderNo" label="订单号" min-width="168" />
        <el-table-column label="用户" min-width="150"><template #default="{ row }"><div><strong>{{ displayName(row.user) }}</strong><div v-if="row.user && row.user.maskedPhone" class="muted">{{ row.user.maskedPhone }}</div></div></template></el-table-column>
        <el-table-column label="奖励类型" width="130"><template #default="{ row }"><el-tag :type="typeTag(row.rewardType)">{{ typeText(row.rewardType) }}</el-tag></template></el-table-column>
        <el-table-column label="奖励金额" width="125"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.amountFen) }}</span></template></el-table-column>
        <el-table-column label="状态" width="105"><template #default="{ row }"><el-tag :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column>
        <el-table-column label="产生时间" width="165"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
        <el-table-column prop="description" label="说明" min-width="190" show-overflow-tooltip />
        <el-table-column label="操作" width="150" fixed="right"><template #default="{ row }"><el-button link type="primary" @click.stop="openDetail(row)">查看详情</el-button></template></el-table-column>
      </el-table>
      <EmptyState v-else :title="filters.rewardType || filters.status || filters.dates.length ? '没有找到符合条件的奖励流水' : '暂无奖励流水'" description="这里显示旧系统的历史奖励记录。" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[20, 50, 100]" :total="total" @current-change="() => { persistQuery(); load(); }" @size-change="search" /></div>
    </div>
    <el-drawer v-model="drawerOpen" title="奖励详情" size="520px" destroy-on-close><div v-loading="detailLoading" class="ledger-detail">
      <template v-if="currentLedger">
        <div class="ledger-amount"><span>奖励金额</span><strong>¥{{ fenToYuan(currentLedger.amountFen) }}</strong><el-tag :type="statusType(currentLedger.status)">{{ statusText(currentLedger.status) }}</el-tag></div>
        <el-descriptions :column="1" border>
          <el-descriptions-item label="奖励ID">{{ currentLedger._id }}</el-descriptions-item>
          <el-descriptions-item label="订单号">{{ currentLedger.sourceOrderNo }}</el-descriptions-item>
          <el-descriptions-item label="订单金额">{{ currentLedger.rewardType === 'TEAM_REWARD' ? '-' : `¥${fenToYuan(detail.order && detail.order.payAmountFen)}` }}</el-descriptions-item>
          <el-descriptions-item label="奖励用户">{{ displayName(detail.user) }}{{ detail.user && detail.user.maskedPhone ? `（${detail.user.maskedPhone}）` : '' }}</el-descriptions-item>
          <el-descriptions-item label="奖励类型">{{ typeText(currentLedger.rewardType) }}</el-descriptions-item>
          <el-descriptions-item label="产生时间">{{ formatDate(currentLedger.createdAt) }}</el-descriptions-item>
          <el-descriptions-item label="说明">{{ currentLedger.description || '-' }}</el-descriptions-item>
        </el-descriptions>
        <section class="detail-section"><h3>计算依据</h3><el-descriptions :column="1" border>
          <template v-if="currentLedger.rewardType === 'DIRECT_REWARD'"><el-descriptions-item label="直属有效订单序号">第 {{ currentLedger.directOrderIndex || '-' }} 单</el-descriptions-item><el-descriptions-item label="奖励比例">{{ currentRule.rateBps ? `${currentRule.rateBps / 100}%` : '-' }}</el-descriptions-item><el-descriptions-item label="奖励基数">¥{{ fenToYuan(currentRule.rewardBaseFen) }}</el-descriptions-item></template>
          <template v-else-if="currentLedger.rewardType === 'TEAM_REWARD'"><el-descriptions-item label="结算季度">{{ currentRule.periodKey || '-' }}</el-descriptions-item><el-descriptions-item label="结算比例">{{ currentRule.rateBps ? `${currentRule.rateBps / 100}%` : '-' }}</el-descriptions-item><el-descriptions-item label="扣减下级业绩">¥{{ fenToYuan(currentRule.excludedDownlinePerformanceFen) }}</el-descriptions-item></template>
          <template v-else-if="currentLedger.rewardType === 'CITY_UMBRELLA_REWARD' || currentLedger.rewardType === 'PROVINCE_UMBRELLA_REWARD'"><el-descriptions-item label="规则版本">{{ currentRule.rewardRuleVersion || '-' }}</el-descriptions-item><el-descriptions-item label="获奖身份">{{ currentRule.winnerIdentityLevel || '-' }}</el-descriptions-item><el-descriptions-item label="祖先层级">第 {{ currentRule.winnerDepth || '-' }} 层</el-descriptions-item><el-descriptions-item label="固定奖励">¥{{ fenToYuan(currentRule.fixedRewardFen) }}</el-descriptions-item><el-descriptions-item label="截断等级">{{ currentRule.cutoffLevel || '-' }}</el-descriptions-item></template>
          <template v-else><el-descriptions-item label="区域">{{ regionText(currentRegion) }}</el-descriptions-item><el-descriptions-item label="区域负责人">{{ displayName(detail.user) }}</el-descriptions-item><el-descriptions-item label="区域级别">{{ currentRegion && currentRegion.regionLevel === 'CITY' ? '市代' : '省代' }}</el-descriptions-item></template>
          <el-descriptions-item label="规则快照">{{ currentLedger.rewardType === 'DIRECT_REWARD' ? `直属循环奖励基数 ¥${fenToYuan(currentRule.rewardBaseFen)}` : currentLedger.rewardType === 'TEAM_REWARD' ? `团队季度奖励比例 ${currentRule.rateBps / 100}%` : (currentLedger.rewardType === 'CITY_UMBRELLA_REWARD' || currentLedger.rewardType === 'PROVINCE_UMBRELLA_REWARD') ? `伞下固定奖 ¥${fenToYuan(currentRule.fixedRewardFen)}` : `历史区域奖励金额 ¥${fenToYuan(currentLedger.amountFen)}` }}</el-descriptions-item>
        </el-descriptions></section>
      </template>
    </div></el-drawer>
    </template>
  </section>
</template>

<style scoped>
.ledger-detail{padding:0 4px}.ledger-amount{display:flex;align-items:center;gap:12px;margin-bottom:20px;padding:18px;border-radius:8px;background:var(--ui-surface-muted)}.ledger-amount span{color:var(--ui-text-secondary)}.ledger-amount strong{margin-right:auto;color:var(--ui-brand-dark);font-size:26px}.detail-section{margin-top:22px}.detail-section h3{margin:0 0 12px;color:var(--ui-text);font-size:16px}.drawer-actions{margin-top:20px}
</style>
