<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { getAgentDetail, getAgentLevelHistory, getAgentPerformanceDetail } from "../services/agent";
import { agentLevelText } from "../utils/agent-level";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const route = useRoute();
const router = useRouter();
const loading = ref(true);
const detail = ref(null);
const histories = ref([]);
const performances = ref([]);
const performanceTotal = ref(0);
const performancePage = ref(1);
const performanceLoading = ref(false);
const progress = computed(() => {
  if (!detail.value) return {};
  const profile = detail.value.user; const rules = detail.value.rules;
  if (profile.identityLevel === "MEMBER") return { title: "晋级区代", lines: [`有效直属人数：${profile.qualifiedDirectMemberCount} / ${rules.memberToDistrict.directValidOrderCount}`, `直属有效订单笔数：${profile.directValidOrderCount}（不等同于有效直属人数）`, `累计下级团队业绩：¥${fenToYuan(profile.cumulativeDownlinePerformanceFen)} / ¥${fenToYuan(rules.memberToDistrict.cumulativeTeamPerformanceFen)}`, "满足人数或业绩任意一项即可晋级区代"] };
  if (profile.identityLevel === "DISTRICT") return { title: "晋级市代", lines: [`累计下级团队业绩：¥${fenToYuan(profile.cumulativeDownlinePerformanceFen)} / ¥${fenToYuan(rules.districtToCity.cumulativeTeamPerformanceFen)}`] };
  if (profile.identityLevel === "CITY") return { title: "晋级省代", lines: [`直属达到市代及以上：${profile.directCityAgentCount} / ${rules.cityToProvince.directCityAgentCount}`] };
  return { title: "最高身份等级", lines: ["当前已为最高身份等级"] };
});
function displayName() { return detail.value && detail.value.user.nickname || "微信用户"; }
async function loadPerformance() {
  performanceLoading.value = true;
  try { const result = await getAgentPerformanceDetail(route.params.id, { page: performancePage.value, pageSize: 10 }); performances.value = result.list || []; performanceTotal.value = result.total || 0; } catch (error) { ElMessage.error(friendlyError(error, "业绩来源加载失败，请稍后重试")); } finally { performanceLoading.value = false; }
}
async function load() {
  loading.value = true;
  try {
    const [agent, history] = await Promise.all([getAgentDetail(route.params.id), getAgentLevelHistory(route.params.id, { page: 1, pageSize: 20 })]);
    detail.value = agent; histories.value = history.list || [];
    await loadPerformance();
  } catch (error) { detail.value = null; ElMessage.error(friendlyError(error, "代理详情加载失败，请稍后重试")); } finally { loading.value = false; }
}
function reasonText(record) { return ({ QUALIFIED_DIRECT_MEMBER_COUNT: "有效直属人数达到条件", DIRECT_ORDER_COUNT: "历史记录：直属有效订单达到条件", TEAM_PERFORMANCE: "累计团队业绩达到条件", DIRECT_CITY_AGENT_COUNT: "直属市代人数达到条件" })[record.reasonType] || "规则自动晋级"; }
function buyerText(row) { return row.buyerUserId === route.params.id ? "本人订单" : `下级团队第 ${row.levelDepth} 层`; }
onMounted(load);
watch(() => route.params.id, (next, previous) => { if (next && next !== previous) load(); });
</script>

<template>
  <section class="page-shell" v-loading="loading">
    <PageHeader title="代理详情" :description="detail ? `查看 ${displayName()} 的身份与团队业绩` : '正在加载代理资料'"><template #actions><el-button @click="router.push({ path: '/agents', query: route.query })">返回代理列表</el-button></template></PageHeader>
    <template v-if="detail">
      <div class="agent-detail-grid">
        <div>
          <div class="section-card"><div class="section-title"><h2>身份信息</h2><span>身份等级永久保留，结算等级按季度业绩计算</span></div><el-descriptions :column="2" border><el-descriptions-item label="当前身份"><el-tag type="primary">{{ agentLevelText(detail.user.identityLevel) }}</el-tag></el-descriptions-item><el-descriptions-item label="本季度结算等级"><el-tag type="info">{{ agentLevelText(detail.user.settlementLevel) }}</el-tag></el-descriptions-item><el-descriptions-item label="身份取得时间">{{ formatDate(detail.user.identityLevelSince) }}</el-descriptions-item><el-descriptions-item label="当前季度">{{ detail.quarterly.periodKey }}</el-descriptions-item><el-descriptions-item label="累计团队业绩"><span class="money">¥{{ fenToYuan(detail.user.cumulativeTeamPerformanceFen) }}</span></el-descriptions-item><el-descriptions-item label="累计下级团队业绩（晋级口径）"><span class="money">¥{{ fenToYuan(detail.user.cumulativeDownlinePerformanceFen) }}</span></el-descriptions-item><el-descriptions-item label="本季度团队业绩"><span class="money">¥{{ fenToYuan(detail.quarterly.teamPerformanceFen) }}</span></el-descriptions-item><el-descriptions-item label="本季度下级团队业绩（结算口径）"><span class="money">¥{{ fenToYuan(detail.quarterly.downlinePerformanceFen) }}</span></el-descriptions-item></el-descriptions></div>
          <div class="section-card"><div class="section-title"><h2>业绩来源</h2><span>仅代表销售业绩，不代表收益或佣金</span></div><el-table v-if="performances.length" :data="performances" v-loading="performanceLoading" border><el-table-column prop="orderNo" label="订单号" min-width="160" /><el-table-column label="来源" width="125"><template #default="{ row }">{{ buyerText(row) }}</template></el-table-column><el-table-column label="业绩金额" width="120"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.performanceFen) }}</span></template></el-table-column><el-table-column label="完成时间" width="165"><template #default="{ row }">{{ formatDate(row.completedAt) }}</template></el-table-column></el-table><EmptyState v-else title="暂无业绩来源" /><div class="pagination"><el-pagination v-model:current-page="performancePage" background layout="total, prev, pager, next" :total="performanceTotal" @current-change="loadPerformance" /></div></div>
          <div class="section-card"><div class="section-title"><h2>等级变更记录</h2><span>由规则自动产生，不能人工修改</span></div><el-table v-if="histories.length" :data="histories" border><el-table-column label="时间" width="170"><template #default="{ row }">{{ formatDate(row.effectiveAt) }}</template></el-table-column><el-table-column label="等级变更" min-width="170"><template #default="{ row }">{{ agentLevelText(row.fromLevel) }} → {{ agentLevelText(row.toLevel) }}</template></el-table-column><el-table-column label="原因" min-width="180"><template #default="{ row }">{{ reasonText(row) }}</template></el-table-column></el-table><EmptyState v-else title="暂无等级变更记录" /></div>
        </div>
        <div><div class="section-card agent-progress-card"><div class="section-title"><h2>{{ progress.title }}</h2></div><p v-for="line in progress.lines" :key="line">{{ line }}</p></div><div class="section-card"><div class="section-title"><h2>用户信息</h2></div><p><strong>{{ displayName() }}</strong></p><el-button type="primary" plain @click="router.push('/users/' + detail.user._id)">查看用户详情</el-button></div><div class="section-card agent-note">特殊商品是否计入代理晋级业绩仍待最终规则确认；当前按已完成订单统一计入测试口径。</div></div>
      </div>
    </template>
    <el-empty v-else-if="!loading" description="代理资料不存在或无法访问" />
  </section>
</template>
