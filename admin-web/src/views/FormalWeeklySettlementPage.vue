<script setup>
import { ref } from "vue";
import PageHeader from "../components/PageHeader.vue";
import { getFormalWeeklySettlement } from "../services/reward";
import { friendlyError } from "../utils/errors";
import { fenToYuan } from "../utils/money";

const settlementDate = ref("");
const page = ref(1);
const result = ref(null);
const loading = ref(false);
const loadError = ref("");
let revision = 0;

const cutoffFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short"
});
const isNotWednesday = (date) => date.getDay() !== 3;
const money = (value) => value == null ? "—" : `¥${fenToYuan(value)}`;
const postingText = (status) => ({ COMPLETE: "已入账", PENDING: "待入账" }[status] || "待核验");

async function load(nextPage = 1) {
  const request = ++revision;
  const week = settlementDate.value;
  page.value = nextPage;
  result.value = null;
  loadError.value = "";
  loading.value = Boolean(week);
  if (!week) return;
  try {
    const response = await getFormalWeeklySettlement({ settlementDate: week, page: nextPage, includeMarketTasks: true });
    if (request !== revision) return;
    if (response?.formalWeekly !== true || response.settlementDate !== week) throw new Error("正式周结查询尚未就绪");
    result.value = response;
  } catch (error) {
    if (request === revision) loadError.value = friendlyError(error, "周结记录加载失败，请重试");
  } finally {
    if (request === revision) loading.value = false;
  }
}
</script>

<template>
  <section class="page-shell" v-loading="loading">
    <PageHeader title="正式周结记录" description="查看直属奖励和团队奖励的周结与入账进度。">
      <template #actions><el-button @click="$router.push('/reward-records')">奖励明细</el-button></template>
    </PageHeader>
    <div class="toolbar-card"><div class="toolbar">
      <el-date-picker v-model="settlementDate" type="date" value-format="YYYY-MM-DD" placeholder="选择周三结算日期"
        :disabled-date="isNotWednesday" @change="load(1)" />
      <el-button :disabled="!settlementDate || loading" @click="load(page)">刷新</el-button>
    </div></div>
    <el-alert v-if="loadError" :title="loadError" type="error" show-icon :closable="false" />
    <template v-if="result">
      <div class="section-card">
        <div class="section-title"><h2>DIRECT 直属奖励</h2><span>截止 {{ cutoffFormat.format(new Date(result.cutoffAt)) }}（北京时间）</span></div>
        <el-empty v-if="!result.direct" description="该期暂无 DIRECT 快照" :image-size="72" />
        <el-descriptions v-else :column="3" border>
          <el-descriptions-item label="状态">{{ postingText(result.direct.walletPostingStatus) }}</el-descriptions-item>
          <el-descriptions-item label="收货来源">{{ result.direct.receiptCount }} 笔</el-descriptions-item>
          <el-descriptions-item label="入账条目">{{ result.direct.postedCount ?? '—' }} / {{ result.direct.itemCount }}</el-descriptions-item>
          <el-descriptions-item label="快照金额">{{ money(result.direct.totalFen) }}</el-descriptions-item>
          <el-descriptions-item label="已入账金额">{{ money(result.direct.postedTotalFen) }}</el-descriptions-item>
        </el-descriptions>
      </div>
      <div class="section-card">
        <div class="section-title"><h2>TEAM 团队奖励</h2><span>已生成来源 {{ result.team.total }} 笔</span></div>
        <el-table :data="result.team.rows" row-key="orderId" empty-text="该期暂无 TEAM 来源" border>
          <el-table-column label="订单" min-width="110"><template #default="{ row }"><router-link :to="'/orders/' + encodeURIComponent(row.orderId)">查看订单</router-link></template></el-table-column>
          <el-table-column prop="recipientCount" label="奖励人数" width="100" />
          <el-table-column label="状态" width="115"><template #default="{ row }">{{ postingText(row.walletPostingStatus) }}</template></el-table-column>
          <el-table-column label="快照金额" min-width="120"><template #default="{ row }">{{ money(row.totalFen) }}</template></el-table-column>
          <el-table-column label="已入账金额" min-width="130"><template #default="{ row }">{{ money(row.postedTotalFen) }}</template></el-table-column>
        </el-table>
        <template v-if="result.receiptProgress">
          <p>收货来源已核对 {{ result.receiptProgress.checkedCount }} / {{ result.receiptProgress.total }} · {{ result.receiptProgress.complete ? '整周已核齐' : '整周待核齐' }}</p>
          <el-table :data="result.receiptProgress.rows" border empty-text="暂无收货记录">
            <el-table-column label="收货来源"><template #default="{row}"><router-link :to="'/orders/' + encodeURIComponent(row.orderId)">查看订单</router-link></template></el-table-column>
            <el-table-column label="处理状态"><template #default="{row}">{{ row.status === 'FAILED' ? '待处理异常' : postingText(row.status) }}</template></el-table-column>
            <el-table-column prop="reason" label="异常原因"/>
          </el-table>
        </template>
        <div v-if="Math.max(result.team.total,result.receiptProgress?.total || 0) > result.team.pageSize" class="pagination">
          <el-pagination :current-page="page" :total="Math.max(result.team.total,result.receiptProgress?.total || 0)" :page-size="result.team.pageSize" layout="prev, pager, next" @current-change="load" />
        </div>
      </div>
    </template>
  </section>
</template>
