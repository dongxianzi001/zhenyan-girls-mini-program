<script setup>
import { ref } from "vue";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { getBusinessAuditTrail } from "../services/reward";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const orderNo = ref("");
const loading = ref(false);
const result = ref(null);
const typeText = (type) => ({ DIRECT_REWARD: "直属奖励", CITY_REWARD: "历史市级区域奖", PROVINCE_REWARD: "历史省级区域奖", CITY_UMBRELLA_REWARD: "市代伞下奖", PROVINCE_UMBRELLA_REWARD: "省代伞下奖", TEAM_REWARD: "团队季度奖励" })[type] || type;
const statusText = (status) => ({ PENDING: "待处理", UNDER_REVIEW: "审核中", APPROVED: "待打款", REJECTED: "已拒绝", PAID: "已打款", SETTLED: "已结算", CANCELLED: "已取消" })[status] || status;
const userName = (user) => user && user.nickname || "用户资料不可用";
async function search() {
  if (!orderNo.value.trim()) return ElMessage.warning("请输入订单号");
  loading.value = true; result.value = null;
  try { result.value = await getBusinessAuditTrail({ orderNo: orderNo.value.trim() }); }
  catch (error) { ElMessage.error(friendlyError(error, "业务链路查询失败，请稍后重试")); }
  finally { loading.value = false; }
}
</script>

<template>
  <section class="page-shell">
    <PageHeader title="业务审计" description="按订单号追溯奖励、技术账本入账和关联用户的结算申请。结算申请不对单笔奖励做资金归因，仅展示该奖励用户后续申请记录。" />
    <div class="toolbar-card"><div class="toolbar"><el-input v-model="orderNo" placeholder="输入订单号" clearable style="width:300px" @keyup.enter="search" /><div class="toolbar__actions"><el-button type="primary" :loading="loading" @click="search">查询链路</el-button></div></div></div>
    <template v-if="result">
      <div class="section-card order-summary"><span>订单号：<b>{{ result.order.orderNo }}</b></span><span>订单状态：{{ result.order.status }}</span><span>规则版本：{{ result.order.rewardRuleVersion || '-' }}</span><span>订单金额：<b>¥{{ fenToYuan(result.order.payAmountFen) }}</b></span></div>
      <div v-if="result.performanceRecord" class="section-card performance-summary"><b>业绩归属快照</b><span>买家：{{ result.performanceRecord.buyerUserId }}</span><span>祖先链：{{ result.performanceRecord.ancestorUserIds.join(' → ') || '-' }}</span></div>
      <div v-if="result.trails.length" class="trail-list">
        <article v-for="trail in result.trails" :key="trail.ledger._id" class="section-card trail-card">
          <div class="trail-head"><div><b>{{ typeText(trail.ledger.rewardType) }}</b><span>{{ userName(trail.user) }}</span></div><strong>¥{{ fenToYuan(trail.ledger.amountFen) }}</strong></div>
          <p>{{ trail.ledger.description || "-" }} · {{ statusText(trail.ledger.status) }} · {{ formatDate(trail.ledger.createdAt) }}</p>
          <div class="trace-row"><b>结算额度流水</b><span v-if="trail.walletRecords.length">{{ trail.walletRecords.map(item => `${item.recordType} ¥${fenToYuan(item.amountFen)}`).join("；") }}</span><span v-else>尚未结算入账</span></div>
          <div class="trace-row"><b>结算申请</b><span v-if="trail.withdrawals.length">{{ trail.withdrawals.map(item => `${statusText(item.status)} ¥${fenToYuan(item.amountFen)}`).join("；") }}</span><span v-else>暂无申请</span></div>
        </article>
      </div>
      <EmptyState v-else title="该订单暂无奖励链路" description="订单完成后，如满足奖励规则会在这里显示。" />
    </template>
  </section>
</template>

<style scoped>
.order-summary,.performance-summary{display:flex;gap:28px;flex-wrap:wrap;color:var(--ui-text-secondary)}.order-summary b,.performance-summary b{color:var(--ui-text)}.performance-summary{margin-top:16px;font-size:13px}.trail-list{display:grid;gap:16px;margin-top:16px}.trail-card{margin:0}.trail-head{display:flex;justify-content:space-between;gap:16px}.trail-head div{display:flex;gap:12px;align-items:center}.trail-head strong{color:var(--ui-brand-dark);font-size:20px}.trail-card p,.trace-row{color:var(--ui-text-secondary);font-size:13px}.trace-row{display:flex;gap:12px;padding-top:10px;border-top:1px solid var(--ui-border)}.trace-row b{min-width:72px;color:var(--ui-text)}
</style>
