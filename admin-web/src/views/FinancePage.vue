<script setup>
import { ref, watch } from "vue";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import FormalWeeklySettlementPage from "./FormalWeeklySettlementPage.vue";
import RewardCenterPage from "./RewardCenterPage.vue";
import V3OperatingRecordsPage from "./V3OperatingRecordsPage.vue";
import { callCloudFunction } from "../services/cloud";
import { readReport, workbook } from "../utils/finance-report";
import { formatDate } from "../utils/date";
import { getOrderStatus } from "../utils/status";
import { fenToYuan } from "../utils/money";

const props = defineProps({ section: String, title: String });
const month = ref(formatDate(new Date()).slice(0, 7));
const orderNo = ref(""), status = ref(""), tab = ref("weekly");
const result = ref(null), loading = ref(false), error = ref(""), exporting = ref(false);
const actions = { overview: "financeOverview", receipts: "financeReceipts", ledger: "financeWalletEntries", reports: "financeMonthlyReport" };
const names = { REWARD_CREDIT: "奖励入账", WITHDRAW_FREEZE: "提现冻结", WITHDRAW_RELEASE: "提现解冻", WITHDRAW_COMPLETE: "提现打款完成" };
const money = n => Number.isSafeInteger(n) ? "¥" + fenToYuan(n) : "—";
const category = row => row.rewardType || names[row.type] || row.type;
let revision = 0;
async function load(page = 1) {
  if (props.section === "overview") month.value = formatDate(new Date()).slice(0,7);
  const current = ++revision;
  result.value = null;
  error.value = "";
  const action = actions[props.section];
  loading.value = Boolean(action);
  if (!action) return;
  try {
    const data = await callCloudFunction("adminRewardApi", { action, month: month.value, orderNo: orderNo.value.trim(), status: status.value, page });
    if (current !== revision) return;
    if (["overview","reports"].includes(props.section)) {
      const report = await readReport(month.value, params => callCloudFunction("adminRewardApi", params), data.opening,
        props.section === "reports", () => current === revision);
      if (current !== revision) return;
      Object.assign(data, report);
    }
    result.value = data;
  } catch (e) {
    if (current === revision) error.value = e.message || "财务数据读取失败，请重试";
  } finally {
    if (current === revision) loading.value = false;
  }
}
watch(() => props.section, () => { tab.value = "weekly"; orderNo.value = ""; status.value = ""; load(); }, { immediate: true });

async function exportReport() {
  const report = result.value;
  if (!report || report.month !== month.value || exporting.value) return;
  exporting.value = true;
  try {
    const { default: writeXlsx } = await import("write-excel-file");
    const read = params => callCloudFunction("adminRewardApi", params);
    const version = revision;
    const { opening } = await read({action:"financeMonthlyReport", month:report.month});
    const fresh = await readReport(report.month,read,opening,true,()=>version === revision);
    if (!fresh || version !== revision) return;
    if (JSON.stringify(fresh.sheets) !== JSON.stringify(report.sheets)) {
      result.value = fresh;
      ElMessage.warning("业务明细已更新，请核对最新金额后重新导出");
      return;
    }
    const sheets = workbook(fresh);
    await writeXlsx(sheets.map(s=>s.data), { sheets:sheets.map(s=>s.sheet), columns:sheets.map(s=>s.columns),
      fileName: "臻颜少女-月度财务报表-" + report.month + ".xlsx" });
  } catch (e) { ElMessage.error("Excel 导出失败，请重试"); }
  finally { exporting.value = false; }
}
</script>

<template>
  <section class="page-shell">
    <PageHeader :title="title">
      <template #actions>
        <el-button v-if="section !== 'settlements'" :loading="loading" @click="load()">刷新</el-button>
        <el-button v-if="section === 'reports'" type="primary" :disabled="!result || loading" :loading="exporting" @click="exportReport">导出 Excel</el-button>
      </template>
    </PageHeader>
    <div v-if="section === 'receipts'" class="toolbar-card toolbar">
      <el-input v-model="orderNo" clearable placeholder="完整订单号" style="width:240px" @keyup.enter="load()" @clear="load()" />
      <el-select v-model="status" style="width:140px" @change="load()"><el-option label="全部订单" value=""/><el-option label="待核款" value="PAYMENT_REVIEW"/><el-option label="待付款" value="PENDING_PAYMENT"/></el-select>
      <el-button type="primary" @click="load()">查询</el-button>
    </div>
    <div v-if="section === 'ledger' || section === 'reports'" class="toolbar-card toolbar">
      <span>入账月份</span><el-date-picker v-model="month" type="month" value-format="YYYY-MM" :clearable="false" @change="load()" />
      <span v-if="section === 'reports'">按北京时间和流水类别汇总发生额</span>
    </div>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    <div v-if="section === 'overview' && result" class="finance-summary">
      <article class="section-card"><h2>会员可提现余额合计</h2><strong>{{ money(result.availableFen) }}</strong><p>{{ result.wallets }} 个正式钱包</p></article>
      <article class="section-card"><h2>冻结金额合计</h2><strong>{{ money(result.frozenFen) }}</strong><p><router-link to="/finance/withdrawals">查看提现申请</router-link></p></article>
      <article class="section-card"><h2>待核款订单</h2><strong>{{ result.paymentReviews }} 笔 · {{ money(result.paymentReviewFen) }}</strong><p><router-link to="/orders?status=PAYMENT_REVIEW">进入核款</router-link></p></article>
      <article class="section-card"><h2>待审核提现</h2><strong>{{ result.withdrawalReviews }} 笔 · {{ money(result.withdrawalReviewFen) }}</strong><p><router-link to="/finance/withdrawals">进入审核</router-link></p></article>
      <article v-for="metric in result.summary" :key="metric.label" class="section-card"><h2>本月{{ metric.label }}</h2><strong>{{ money(metric.amountFen) }}</strong></article>
    </div>
    <div v-if="section === 'settlements'" class="section-card">
      <el-tabs v-model="tab"><el-tab-pane label="DIRECT / TEAM 周结" name="weekly"/><el-tab-pane label="PEER / 全国双池月结" name="monthly"/><el-tab-pane label="奖励明细" name="sources"/></el-tabs>
      <FormalWeeklySettlementPage v-if="tab === 'weekly'" />
      <RewardCenterPage v-else-if="tab === 'monthly'" />
      <V3OperatingRecordsPage v-else />
    </div>
    <div v-if="result && ['receipts','ledger','reports'].includes(section)" class="section-card">
      <el-table v-if="section === 'reports'" :data="result.summary"><el-table-column prop="label" label="月度指标"/><el-table-column label="金额"><template #default="{row}">{{ money(row.amountFen) }}</template></el-table-column></el-table>
      <el-table v-else :data="result.rows" border :empty-text="section === 'receipts' ? '无符合条件的正式订单' : '本月暂无正式钱包流水'">
        <template v-if="section === 'receipts'">
          <el-table-column prop="orderNo" label="订单号" min-width="182"/>
          <el-table-column label="订单金额" width="120"><template #default="{row}">{{ money(row.payAmountFen) }}</template></el-table-column>
          <el-table-column label="申报金额" width="110"><template #default="{row}">{{ money(row.declaredFen) }}</template></el-table-column>
          <el-table-column label="凭据核实金额" width="130"><template #default="{row}">{{ money(row.actualFen) }}</template></el-table-column>
          <el-table-column prop="bankReference" label="银行交易流水" min-width="160"/>
          <el-table-column prop="bankReceivedDate" label="银行到账日" width="125"/>
          <el-table-column prop="operator" label="核款人" min-width="130" show-overflow-tooltip/>
          <el-table-column label="内部核款时间" min-width="155"><template #default="{row}">{{ formatDate(row.confirmedAt) }}</template></el-table-column>
          <el-table-column prop="bankVoucherRef" label="原始银行凭据" min-width="160" show-overflow-tooltip/>
          <el-table-column prop="evidenceId" label="核款记录" min-width="175" show-overflow-tooltip/>
          <el-table-column label="订单状态" min-width="112"><template #default="{row}">{{ getOrderStatus(row.status).label }}</template></el-table-column>
          <el-table-column label="核款结果" min-width="135"><template #default="{row}">{{ row.resultText }}</template></el-table-column>
          <el-table-column label="下单时间" min-width="155"><template #default="{row}">{{ formatDate(row.createdAt) }}</template></el-table-column>
          <el-table-column label="操作" width="115"><template #default="{row}"><router-link :to="'/orders/'+encodeURIComponent(row._id)">{{ row.status === 'PAYMENT_REVIEW' ? '查看并核款' : '查看凭据' }}</router-link></template></el-table-column>
        </template>
        <template v-else>
          <el-table-column v-if="section === 'ledger'" label="入账时间" min-width="155"><template #default="{row}">{{ formatDate(row.createdAt) }}</template></el-table-column>
          <el-table-column label="类别" min-width="135"><template #default="{row}">{{ category(row) }}</template></el-table-column>
          <el-table-column v-if="section === 'reports'" prop="count" label="笔数" width="100"/>
          <el-table-column label="发生金额" min-width="135"><template #default="{row}">{{ money(row.amountFen) }}</template></el-table-column>
          <template v-if="section === 'ledger'">
            <el-table-column label="可用余额变动" min-width="175"><template #default="{row}">{{ money(row.beforeAvailableFen) }} → {{ money(row.afterAvailableFen) }}</template></el-table-column>
            <el-table-column label="冻结余额变动" min-width="175"><template #default="{row}">{{ row.beforeFrozenFen == null ? '无冻结变动' : money(row.beforeFrozenFen)+' → '+money(row.afterFrozenFen) }}</template></el-table-column>
            <el-table-column prop="memberId" label="会员编号" min-width="180" show-overflow-tooltip/>
            <el-table-column label="来源凭据" min-width="220" show-overflow-tooltip><template #default="{row}">{{ row.creditId || row.requestId }}</template></el-table-column>
            <el-table-column prop="_id" label="流水编号" min-width="180" show-overflow-tooltip/>
          </template>
        </template>
      </el-table>
      <div v-if="result.total > result.pageSize" class="pagination"><el-pagination :current-page="result.page" :total="result.total" :page-size="result.pageSize" layout="prev,pager,next" @current-change="load" /></div>
    </div>
    <el-skeleton v-if="loading" :rows="3" animated class="section-card" />
  </section>
</template>
<style scoped>
.finance-summary { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:16px }
.finance-summary h2 { font-size:15px; margin:0 0 15px }
.finance-summary strong { font-size:28px; font-variant-numeric:tabular-nums }
.finance-summary p { font-size:13px; margin:12px 0 0 }
</style>
