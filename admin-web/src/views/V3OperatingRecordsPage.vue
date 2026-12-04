<script setup>
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { adminEnvironment } from "../config/environment";
import { listV3RewardSources, getV3PromotionResults } from "../services/reward";
import { agentLevelText } from "../utils/agent-level";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";
import { fenToYuan } from "../utils/money";

const props = defineProps({ promotion: Boolean });
const route = useRoute();
const router = useRouter();
const formal = adminEnvironment.environmentName === "production";
const page = ref(1);
const type = ref("DIRECT");
const month = ref(new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", timeZone: "Asia/Shanghai" }).format(new Date()));
const loading = ref(false);
const errorText = ref("");
const rows = ref([]);
const total = ref(0);
const run = ref(null);
const userId = computed(() => typeof route.query.userId === "string" ? route.query.userId : "");
const orderId = computed(() => typeof route.query.orderId === "string" ? route.query.orderId : "");
const runLabels = { PREPARING: "准备中", APPLYING: "处理中", COMPLETE: "已完成" };
let revision = 0;

async function load() {
  const current = ++revision;
  rows.value = []; total.value = 0; run.value = null; errorText.value = "";
  if (props.promotion && !month.value) { loading.value = false; return; }
  loading.value = true;
  try {
    const result = props.promotion ? await getV3PromotionResults(month.value, page.value)
      : await listV3RewardSources({ type: type.value, userId: userId.value, orderId: orderId.value, page: page.value });
    if (current !== revision) return;
    if (result.formal !== formal) throw new Error("记录所属环境不匹配");
    rows.value = result.list;
    total.value = result.total;
    run.value = result.run || null;
  } catch (error) {
    if (current === revision) errorText.value = friendlyError(error, "记录加载失败，请重试");
  } finally { if (current === revision) loading.value = false; }
}

function search() { page.value = 1; load(); }
watch([() => props.promotion, userId, orderId], search, { immediate: true });
</script>

<template>
  <section class="page-shell">
    <PageHeader :title="promotion ? '月度晋级结果' : '奖励明细'"
      :description="promotion ? '查询按月执行的自动晋级及人工授级结果。' : '查看直属、团队和平级奖励，按来源追溯到订单和会员。'">
      <template #actions><el-button @click="router.push(promotion ? '/agents' : formal ? '/weekly-settlement' : '/reward-center')">{{ promotion ? '返回代理管理' : formal ? '返回周结记录' : '返回奖励中心' }}</el-button></template>
    </PageHeader>
    <el-alert v-if="!formal && !promotion" title="当前展示 TEST 模拟奖励记录" type="info" :closable="false" />
    <div class="toolbar-card">
      <div class="toolbar">
        <el-date-picker v-if="promotion" v-model="month" type="month" value-format="YYYY-MM" placeholder="选择生效月份" @change="search" />
        <el-select v-else v-model="type" style="width:180px" aria-label="奖励类型" @change="search">
          <el-option value="DIRECT" label="直属奖励 · DIRECT" />
          <el-option value="TEAM" label="团队奖励 · TEAM" />
          <el-option value="PEER" label="平级奖励 · PEER" />
        </el-select>
        <el-button :disabled="loading" @click="load">刷新</el-button>
        <el-tag v-if="!promotion && userId">所选会员</el-tag>
        <el-tag v-if="!promotion && orderId">所选订单</el-tag>
        <el-button v-if="!promotion && (userId || orderId)" link type="primary" @click="router.replace('/reward-records')">查看全部</el-button>
      </div>
    </div>
    <div class="table-card" v-loading="loading">
      <el-alert v-if="errorText" :title="errorText" type="error" :closable="false"><el-button link @click="load">重试</el-button></el-alert>
      <template v-else-if="promotion">
        <el-descriptions v-if="run" :column="3" border>
          <el-descriptions-item label="处理状态">{{ runLabels[run.status] || '待核对' }}</el-descriptions-item>
          <el-descriptions-item label="自动晋级人数">{{ run.automaticCount }}</el-descriptions-item>
          <el-descriptions-item label="人工授级处理数">{{ run.manualCount }}</el-descriptions-item>
          <el-descriptions-item label="生效时间">{{ formatDate(run.effectiveAt) }}</el-descriptions-item>
          <el-descriptions-item label="完成时间">{{ run.completedAt ? formatDate(run.completedAt) : '—' }}</el-descriptions-item>
        </el-descriptions>
        <el-table v-if="rows.length" :data="rows" row-key="_id">
          <el-table-column label="会员" min-width="200"><template #default="{ row }"><router-link v-if="row.userId" :to="'/users/' + encodeURIComponent(row.userId)">{{ row.userId }}</router-link><span v-else>来源待核对</span></template></el-table-column>
          <el-table-column label="等级" min-width="160"><template #default="{ row }">{{ agentLevelText(row.fromLevel) }} → {{ agentLevelText(row.toLevel) }}</template></el-table-column>
          <el-table-column label="方式" width="120"><template #default="{ row }">{{ row.source === 'MANUAL' ? '人工授级' : '自动晋级' }}</template></el-table-column>
          <el-table-column label="结果" width="175"><template #default="{ row }">{{ row.outcome === 'APPLIED' ? '已生效' : row.outcome === 'SUPERSEDED' ? '同日已达到该等级或以上' : '待核对' }}</template></el-table-column>
        </el-table>
        <EmptyState v-else-if="!loading" :title="!run ? '该月份暂无晋级批次' : run.status === 'COMPLETE' ? '该月份没有等级变更记录' : '批次完成后显示明细'" />
      </template>
      <template v-else>
        <el-alert v-if="formal && type === 'PEER'" title="平级奖励当前展示应计记录，未入账的金额不计入可提现余额。" type="info" :closable="false" />
        <el-table v-if="rows.length" :data="rows" row-key="_id">
          <el-table-column label="受益会员" min-width="205"><template #default="{ row }"><router-link v-if="row.userId" :to="'/users/' + encodeURIComponent(row.userId)">{{ row.userId }}</router-link><span v-else>来源待核对</span></template></el-table-column>
          <el-table-column label="来源订单" min-width="205"><template #default="{ row }"><router-link v-if="row.orderId" :to="'/orders/' + encodeURIComponent(row.orderId)">查看订单 {{ row.orderId }}</router-link><span v-else>来源待核对</span></template></el-table-column>
          <el-table-column label="奖励金额" width="120"><template #default="{ row }">{{ row.amountFen == null ? '待核对' : '¥' + fenToYuan(row.amountFen) }}</template></el-table-column>
          <el-table-column label="归属账期" min-width="115"><template #default="{ row }">{{ row.period || '—' }}</template></el-table-column>
          <el-table-column label="状态" width="110"><template #default="{ row }">{{ row.status === 'SETTLED' ? '已结算' : row.status === 'ACCRUED' ? '已应计' : '模拟过账' }}</template></el-table-column>
          <el-table-column label="记录时间" width="170"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
        </el-table>
        <EmptyState v-else-if="!loading" title="暂无符合条件的奖励记录" />
      </template>
      <div v-if="total > 20 && !errorText" class="pagination"><el-pagination v-model:current-page="page" :total="total" :page-size="20" layout="total, prev, pager, next" @current-change="load" /></div>
    </div>
  </section>
</template>
