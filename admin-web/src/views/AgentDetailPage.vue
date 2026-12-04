<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { getAgentDetail, getV3AgentDetail, getAgentLevelHistory, getAgentPerformanceDetail, approveManualV3Grade, listManualV3Grades } from "../services/agent";
import { agentLevelText } from "../utils/agent-level";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";
import { adminEnvironment } from "../config/environment";

const formal = adminEnvironment.environmentName === "production";
const route = useRoute();
const router = useRouter();
const loading = ref(true);
const detail = ref(null);
const legacyError = ref(false);
const v3Detail = ref(null);
const v3Error = ref(false);
const grantDialog = ref(false);
const grantLevel = ref("");
const grantMonth = ref("");
const grantSaving = ref(false);
const grants = ref([]);
const grantsPage = ref(1);
const grantsTotal = ref(0);
const grantsLoading = ref(false);
const grantsError = ref(false);
let grantsRequest = 0;
let detailRequest = 0;
let performanceRequest = 0;
const histories = ref([]);
const historyError = ref(false);
const performances = ref([]);
const performanceError = ref(false);
const performanceTotal = ref(0);
const performancePage = ref(1);
const performanceLoading = ref(false);
function readWithTimeout(request) {
  let timer;
  return Promise.race([request, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("读取超时，请重试")), 12000); })])
    .finally(() => clearTimeout(timer));
}
const progress = computed(() => {
  if (!detail.value) return {};
  const profile = detail.value.user; const rules = detail.value.rules;
  if (profile.identityLevel === "MEMBER") return { title: "晋级区代", lines: [`有效直属人数：${profile.qualifiedDirectMemberCount} / ${rules.memberToDistrict.directValidOrderCount}`, `直属有效订单笔数：${profile.directValidOrderCount}（不等同于有效直属人数）`, `累计下级团队业绩：¥${fenToYuan(profile.cumulativeDownlinePerformanceFen)} / ¥${fenToYuan(rules.memberToDistrict.cumulativeTeamPerformanceFen)}`, "历史规则曾使用任一条件；该口径不适用于 V3"] };
  if (profile.identityLevel === "DISTRICT") return { title: "晋级市代", lines: [`累计下级团队业绩：¥${fenToYuan(profile.cumulativeDownlinePerformanceFen)} / ¥${fenToYuan(rules.districtToCity.cumulativeTeamPerformanceFen)}`] };
  if (profile.identityLevel === "CITY") return { title: "晋级省代", lines: [`直属达到市代及以上：${profile.directCityAgentCount} / ${rules.cityToProvince.directCityAgentCount}`] };
  return { title: "最高身份等级", lines: ["当前已为最高身份等级"] };
});
const canApproveGrant = computed(() => v3Detail.value?.enrolled === true && (!formal || v3Detail.value.canApproveManualGrade === true));
function displayName() { return detail.value?.user?.nickname || v3Detail.value?.nickname || `会员 ${route.params.id}`; }
async function loadPerformance() {
  const userId = route.params.id;
  const request = ++performanceRequest;
  performanceLoading.value = true;
  performanceError.value = false;
  try { const result = await readWithTimeout(getAgentPerformanceDetail(userId, { page: performancePage.value, pageSize: 10 })); if (route.params.id === userId && request === performanceRequest) { performances.value = result.list || []; performanceTotal.value = result.total || 0; } } catch (error) { if (route.params.id === userId && request === performanceRequest) { performanceError.value = true; ElMessage.error(friendlyError(error, "业绩来源加载失败，请稍后重试")); } } finally { if (route.params.id === userId && request === performanceRequest) performanceLoading.value = false; }
}
async function loadGrants() {
  const userId = route.params.id;
  const request = ++grantsRequest;
  grantsLoading.value = true;
  grantsError.value = false;
  try {
    const result = await readWithTimeout(listManualV3Grades(userId, { page: grantsPage.value, pageSize: 10 }));
    if (formal && result?.formalV3 !== true) throw new Error("正式授级记录服务尚未就绪");
    if (route.params.id === userId && request === grantsRequest) { grants.value = result.list || []; grantsTotal.value = result.total || 0; }
  } catch (_) { if (route.params.id === userId && request === grantsRequest) grantsError.value = true; }
  finally { if (route.params.id === userId && request === grantsRequest) grantsLoading.value = false; }
}
async function load() {
  const userId = route.params.id;
  const request = ++detailRequest;
  loading.value = true;
  detail.value = null;
  legacyError.value = false;
  v3Detail.value = null;
  v3Error.value = false;
  historyError.value = false; performanceError.value = false;
  grantDialog.value = false; grantLevel.value = ""; grantMonth.value = "";
  performanceRequest++; performanceLoading.value = false; performances.value = []; performanceTotal.value = 0; performancePage.value = 1; histories.value = [];
  grantsRequest++; grantsLoading.value = false; grants.value = []; grantsPage.value = 1; grantsTotal.value = 0; grantsError.value = false;
  try {
    const [agent, history, v3] = await Promise.all([formal ? null : readWithTimeout(getAgentDetail(userId)).catch(() => { if (request === detailRequest && route.params.id === userId) legacyError.value = true; return null; }), formal ? null : readWithTimeout(getAgentLevelHistory(userId, { page: 1, pageSize: 20 })).catch(() => { if (request === detailRequest && route.params.id === userId) historyError.value = true; return null; }),
      readWithTimeout(getV3AgentDetail(userId)).catch(() => { if (request === detailRequest && route.params.id === userId) v3Error.value = true; return null; })]);
    if (request !== detailRequest || route.params.id !== userId) return;
    detail.value = agent; histories.value = history ? history.list || [] : [];
    v3Detail.value = !formal || v3?.formalV3 === true ? v3 : null;
    if (formal && !v3Detail.value) v3Error.value = true;
    loading.value = false;
    await Promise.all([v3Detail.value?.enrolled ? loadGrants() : null, formal ? null : loadPerformance()]);
  } catch (error) { if (request === detailRequest && route.params.id === userId) { detail.value = null; ElMessage.error(friendlyError(error, "代理详情加载失败，请稍后重试")); } } finally { if (request === detailRequest && route.params.id === userId) loading.value = false; }
}
function reasonText(record) { return ({ QUALIFIED_DIRECT_MEMBER_COUNT: "有效直属人数达到条件", DIRECT_ORDER_COUNT: "历史记录：直属有效订单达到条件", TEAM_PERFORMANCE: "累计团队业绩达到条件", DIRECT_CITY_AGENT_COUNT: "直属市代人数达到条件" })[record.reasonType] || "规则自动晋级"; }
function buyerText(row) { return row.buyerUserId === route.params.id ? "本人订单" : `下级团队第 ${row.levelDepth} 层`; }
async function submitGrant() {
  if (!grantLevel.value || !grantMonth.value || grantSaving.value || (formal && !canApproveGrant.value)) return;
  const userId = route.params.id;
  const targetLevel = grantLevel.value;
  const effectiveMonth = grantMonth.value;
  const request = detailRequest;
  grantSaving.value = true;
  let sent = false;
  let slowTimer;
  try {
    await ElMessageBox.confirm(`确认审批 ${displayName()} 于 ${effectiveMonth} 1 日生效为${agentLevelText(targetLevel)}？`, "确认人工授级", { type: "warning" });
    if (route.params.id !== userId || request !== detailRequest || !grantDialog.value) return;
    sent = true;
    slowTimer = setTimeout(() => {
      if (route.params.id === userId && request === detailRequest && grantSaving.value) {
        ElMessage.warning("审批请求仍在处理中，请稍候；如离开页面，请先核对授级记录。");
      }
    }, 12000);
    const result = await approveManualV3Grade(userId, targetLevel, effectiveMonth);
    if (route.params.id !== userId || request !== detailRequest) return;
    ElMessage.success(result.created ? "授级已审批，等待月初处理" : "该授级已审批，无需重复提交");
    grantDialog.value = false; grantsPage.value = 1; await loadGrants();
  } catch (error) {
    if (error === "cancel" || error === "close" || route.params.id !== userId || request !== detailRequest) return;
    if (sent && (!error?.functionName || error.code === "INTERNAL_ERROR")) {
      ElMessage.warning("审批结果尚未确定，请核对授级记录后再操作。");
      grantDialog.value = false; grantsPage.value = 1; await loadGrants();
    } else ElMessage.error(friendlyError(error, "授级审批失败，请稍后重试"));
  }
  finally { clearTimeout(slowTimer); grantSaving.value = false; }
}
onMounted(load);
watch(() => route.params.id, (next, previous) => { if (next && next !== previous) load(); });
</script>

<template>
  <section class="page-shell" v-loading="loading">
    <PageHeader title="代理详情" :description="detail || v3Detail ? `查看 ${displayName()} 的代理资料` : ''"><template #actions><el-button @click="router.push({ path: '/agents', query: route.query })">返回代理列表</el-button></template></PageHeader>
    <el-alert v-if="legacyError" title="历史身份资料加载失败，请重试。" type="warning" :closable="false" show-icon><el-button link @click="load">重试加载</el-button></el-alert>
    <template v-if="detail || v3Detail || v3Error">
      <div class="agent-detail-grid">
        <div>
          <div class="section-card"><div class="section-title"><h2>V3 身份与成长</h2><span>已处理的收货业绩，可能存在处理延迟</span></div>
            <p v-if="v3Error">V3 资料暂时无法读取，请 <el-button link type="primary" @click="load">重试</el-button>。</p>
            <p v-else-if="v3Detail && !v3Detail.enrolled">尚未建立 V3 会员身份。</p>
            <el-descriptions v-else-if="v3Detail" :column="2" border>
              <el-descriptions-item label="当前等级"><el-tag type="primary">{{ agentLevelText(v3Detail.identityLevel) }}</el-tag></el-descriptions-item>
              <el-descriptions-item label="等级生效时间">{{ formatDate(v3Detail.identityLevelSince) }}</el-descriptions-item>
              <el-descriptions-item label="终身累计业绩 L"><span class="money">¥{{ fenToYuan(v3Detail.lifetimePerformanceFen) }}</span></el-descriptions-item>
              <el-descriptions-item label="已绑定直属人数">{{ v3Detail.directCount }}</el-descriptions-item>
              <el-descriptions-item label="已处理合格直属人数">{{ v3Detail.processedQualifiedDirectCount }}</el-descriptions-item>
            </el-descriptions>
            <el-button v-if="canApproveGrant" type="primary" plain @click="grantDialog = true">审批人工授级</el-button>
            <p v-else-if="formal && v3Detail?.enrolled">月度晋级未开放审批，现有记录可查询。</p>
          </div>
          <div v-if="v3Detail && v3Detail.enrolled" class="section-card" v-loading="grantsLoading"><div class="section-title"><h2>V3 人工授级记录</h2><span>审批与月初处理状态</span></div>
            <p v-if="grantsError">记录加载失败，请 <el-button link type="primary" @click="loadGrants">重试</el-button></p>
            <el-table v-else-if="grants.length" :data="grants" border>
              <el-table-column label="生效月份" prop="effectiveMonth" min-width="105" />
              <el-table-column label="审批时等级 → 目标等级" min-width="170"><template #default="{ row }">{{ agentLevelText(row.fromLevelAtApproval) }} → {{ agentLevelText(row.targetLevel) }}</template></el-table-column>
              <el-table-column label="状态" min-width="110"><template #default="{ row }">{{ ({ APPROVED: '待月初处理', APPLIED: '已生效', SUPERSEDED: '无需降级' })[row.status] || '状态异常' }}</template></el-table-column>
              <el-table-column label="审批时间" min-width="165"><template #default="{ row }">{{ formatDate(row.approvedAt) }}</template></el-table-column>
              <el-table-column v-if="!formal" label="审批人标识" prop="approvedBy" min-width="150" />
            </el-table><EmptyState v-else-if="!grantsLoading" title="暂无人工授级记录" />
            <el-pagination v-if="grantsTotal > 10" v-model:current-page="grantsPage" background layout="total, prev, pager, next" :total="grantsTotal" :page-size="10" @current-change="loadGrants" />
          </div>
          <div v-if="detail" class="section-card"><div class="section-title"><h2>历史身份信息</h2><span>以下为旧系统资料，不代表 V3 身份或晋级资格</span></div><el-descriptions :column="2" border><el-descriptions-item label="当前身份"><el-tag type="primary">{{ agentLevelText(detail.user.identityLevel) }}</el-tag></el-descriptions-item><el-descriptions-item label="本季度结算等级"><el-tag type="info">{{ agentLevelText(detail.user.settlementLevel) }}</el-tag></el-descriptions-item><el-descriptions-item label="身份取得时间">{{ formatDate(detail.user.identityLevelSince) }}</el-descriptions-item><el-descriptions-item label="当前季度">{{ detail.quarterly.periodKey }}</el-descriptions-item><el-descriptions-item label="累计团队业绩"><span class="money">¥{{ fenToYuan(detail.user.cumulativeTeamPerformanceFen) }}</span></el-descriptions-item><el-descriptions-item label="累计下级团队业绩（晋级口径）"><span class="money">¥{{ fenToYuan(detail.user.cumulativeDownlinePerformanceFen) }}</span></el-descriptions-item><el-descriptions-item label="本季度团队业绩"><span class="money">¥{{ fenToYuan(detail.quarterly.teamPerformanceFen) }}</span></el-descriptions-item><el-descriptions-item label="本季度下级团队业绩（结算口径）"><span class="money">¥{{ fenToYuan(detail.quarterly.downlinePerformanceFen) }}</span></el-descriptions-item></el-descriptions></div>
          <div v-if="!formal" class="section-card" v-loading="performanceLoading"><div class="section-title"><h2>历史业绩来源</h2><span>旧系统记录，不代表 V3 业绩</span></div><p v-if="performanceError">历史业绩加载失败，请 <el-button link type="primary" @click="loadPerformance">重试</el-button></p><el-table v-else-if="performances.length" :data="performances" border><el-table-column prop="orderNo" label="订单号" min-width="160" /><el-table-column label="来源" width="125"><template #default="{ row }">{{ buyerText(row) }}</template></el-table-column><el-table-column label="业绩金额" width="120"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.performanceFen) }}</span></template></el-table-column><el-table-column label="完成时间" width="165"><template #default="{ row }">{{ formatDate(row.completedAt) }}</template></el-table-column></el-table><EmptyState v-else-if="!performanceLoading" title="暂无业绩来源" /><div v-if="!performanceError" class="pagination"><el-pagination v-model:current-page="performancePage" background layout="total, prev, pager, next" :total="performanceTotal" @current-change="loadPerformance" /></div></div>
          <div v-if="!formal" class="section-card"><div class="section-title"><h2>历史等级变更记录</h2><span>仅供审计查询</span></div><p v-if="historyError">历史等级记录加载失败，请 <el-button link type="primary" @click="load">重试</el-button></p><el-table v-else-if="histories.length" :data="histories" border><el-table-column label="时间" width="170"><template #default="{ row }">{{ formatDate(row.effectiveAt) }}</template></el-table-column><el-table-column label="等级变更" min-width="170"><template #default="{ row }">{{ agentLevelText(row.fromLevel) }} → {{ agentLevelText(row.toLevel) }}</template></el-table-column><el-table-column label="原因" min-width="180"><template #default="{ row }">{{ reasonText(row) }}</template></el-table-column></el-table><EmptyState v-else title="暂无等级变更记录" /></div>
        </div>
        <div><div v-if="detail" class="section-card agent-progress-card"><div class="section-title"><h2>历史规则参考：{{ progress.title }}</h2></div><p v-for="line in progress.lines" :key="line">{{ line }}</p></div><div class="section-card"><div class="section-title"><h2>用户信息</h2></div><p><strong>{{ displayName() }}</strong></p><el-button type="primary" plain @click="router.push('/users/' + route.params.id)">查看用户详情</el-button></div><div class="section-card agent-note">V3 晋级按月核算，人数或培养条件与终身 L 业绩条件须同时满足；面膜计入合格业绩，不计直属主套餐购买人数。</div></div>
      </div>
    </template>
    <el-empty v-else-if="!loading" description="代理资料不存在或无法访问" />
    <el-dialog v-model="grantDialog" title="审批 V3 人工授级" width="480px" :close-on-click-modal="false">
      <p>提前审批后于所选月份 1 日北京时间生效；只升不降，不追溯历史奖励，也不计入上级培养人数。</p>
      <el-alert title="审批通过后，由当前环境的月度晋级任务在生效月处理。" type="info" :closable="false" show-icon style="margin-bottom:16px" />
      <el-form label-position="top">
        <el-form-item label="目标等级"><el-select v-model="grantLevel" placeholder="请选择等级"><el-option label="区代" value="DISTRICT" /><el-option label="市代" value="CITY" /><el-option label="省代" value="PROVINCE" /></el-select></el-form-item>
        <el-form-item label="生效月份"><el-date-picker v-model="grantMonth" type="month" value-format="YYYY-MM" placeholder="选择未来月份" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="grantDialog = false">取消</el-button><el-button type="primary" :disabled="!grantLevel || !grantMonth" :loading="grantSaving" @click="submitGrant">审批</el-button></template>
    </el-dialog>
  </section>
</template>
