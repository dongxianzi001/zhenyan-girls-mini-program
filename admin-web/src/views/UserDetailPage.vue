<script setup>
import { computed, onMounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import OrderStatusTag from "../components/OrderStatusTag.vue";
import EmptyState from "../components/EmptyState.vue";
import { getUserDetail, updateUserRemark } from "../services/user";
import { getAgentDetail, getV3AgentDetail, getV3ReferralInfo, listV3DirectMembers } from "../services/agent";
import { agentLevelText } from "../utils/agent-level";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";
import { adminEnvironment } from "../config/environment";

const formal = adminEnvironment.environmentName === "production";
const route = useRoute();
const router = useRouter();
const loading = ref(true);
const loadError = ref("");
const savingRemark = ref(false);
const detail = ref(null);
const avatarPreview = ref("");
const agentProfile = ref(null);
const v3Detail = ref(null);
const v3Error = ref(false);
const v3Referral = ref(null);
const v3ReferralError = ref(false);
const referralStatusText = { BOUND: "已正式绑定", PENDING: "待首次确认收货生效", UNBOUND: "未绑定", REVIEW: "待核对", NOT_ENROLLED: "未建立会员身份" };
const referralReasonText = {
  V3_MEMBER_INCONSISTENT: "会员身份记录不一致。",
  V3_REFERRAL_INCONSISTENT: "会员、推荐关系或候选推荐人记录不一致。",
  REFERRER_USER_MISSING: "推荐人的会员资料缺失。",
  RECEIPT_WITHOUT_IDENTITY: "有收货订单，但缺少会员身份记录。",
  RECEIPT_EVIDENCE_INVALID: "首次收货订单和收货事件无法相互核验。",
  BINDING_SOURCE_MISMATCH: "绑定来源或收货时的直属推荐人与现有关系不一致。",
  RECEIPT_UNBOUND_REVIEW: "已收货且存在候选或历史推荐证据，但缺少正式绑定。",
  NO_REFERRER_AT_RECEIPT: "首次收货时没有推荐人，邀请码录入期已结束。",
  BINDING_WITHOUT_RECEIPT: "已有正式绑定，但未找到收货订单。",
  ACCOUNT_INACTIVE: "当前账号不可录入邀请码。"
};
const directOpen = ref(false), directLoading = ref(false), directError = ref(""), directRows = ref([]), directPage = ref(1), directTotal = ref(0);
const referralPath = ref([]);
let directRevision = 0;
const legacyAgentError = ref(false);
let loadRevision = 0;
function readWithTimeout(request) {
  let timer;
  return Promise.race([request, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("读取超时，请重试")), 12000); })])
    .finally(() => clearTimeout(timer));
}
const remarkForm = reactive({ adminRemark: "" });
const statusCards = computed(() => detail.value ? [
  { label: "订单总数", value: detail.value.orderSummary.total },
  { label: "待付款", value: detail.value.orderSummary.pendingPayment },
  { label: "待发货", value: detail.value.orderSummary.paid },
  { label: "待收货", value: detail.value.orderSummary.shipped },
  { label: "已完成", value: detail.value.orderSummary.received }
] : []);

function displayName() { return detail.value && detail.value.user.nickname || "微信用户"; }
const returnToAgents = computed(() => formal && route.query.from === "agents");
function returnToList() {
  if (returnToAgents.value) return router.push({ path: "/agents", query: { level: route.query.level, page: route.query.page } });
  return router.push({ path: "/users", query: route.query });
}
function addressText(address) { return [address.province, address.city, address.district, address.detailAddress].filter(Boolean).join(" "); }
function orderSummary(order) { return (order.items || []).map((item) => `${item.name} ×${item.quantity}`).join("、") || "-"; }
function openReferrer() { if (detail.value && detail.value.referral && detail.value.referral.referrer) router.push("/users/" + detail.value.referral.referrer.userId); }
function viewDirectReferrals() { if (detail.value) router.push({ path: "/users", query: { referrerUserId: detail.value.user._id } }); }
async function loadV3DirectMembers() {
  const userId = route.params.id, revision = ++directRevision;
  const parentId = referralPath.value.at(-1)?.userId || userId;
  directLoading.value = true; directError.value = "";
  try {
    const result = await readWithTimeout(listV3DirectMembers(parentId, { page: directPage.value, pageSize: 20 }));
    if (formal && result?.formalV3 !== true) throw new Error("正式推荐查询服务尚未就绪");
    if (revision !== directRevision || route.params.id !== userId) return;
    directRows.value = result.list || []; directTotal.value = result.total || 0;
  } catch (error) {
    if (revision === directRevision && route.params.id === userId) directError.value = friendlyError(error, "V3 直属成员加载失败");
  } finally { if (revision === directRevision && route.params.id === userId) directLoading.value = false; }
}
function browseDownline(row) {
  if (row.syntheticTestMember || referralPath.value.some((item) => item.userId === row.userId) || row.userId === route.params.id) return;
  referralPath.value = [...referralPath.value, row];
  directPage.value = 1;
  directRows.value = [];
  loadV3DirectMembers();
}
function goToReferralLevel(depth) {
  referralPath.value = referralPath.value.slice(0, depth);
  directPage.value = 1;
  directRows.value = [];
  loadV3DirectMembers();
}
function toggleV3DirectMembers() {
  directOpen.value = !directOpen.value;
  if (directOpen.value) { directPage.value = 1; loadV3DirectMembers(); }
  else { directRevision++; directLoading.value = false; }
}
async function load() {
  const revision = ++loadRevision;
  const userId = String(route.params.id || "");
  loading.value = true;
  loadError.value = "";
  detail.value = null; agentProfile.value = null; v3Detail.value = null; v3Referral.value = null;
  directRevision++; directOpen.value = false; directLoading.value = false; directError.value = ""; directRows.value = []; directPage.value = 1; directTotal.value = 0; referralPath.value = [];
  avatarPreview.value = ""; v3Error.value = false; v3ReferralError.value = false; legacyAgentError.value = false;
  try {
    const [userResult, legacyResult, v3Result, referralResult] = await Promise.allSettled([
      readWithTimeout(getUserDetail(userId)),
      formal ? null : readWithTimeout(getAgentDetail(userId)),
      readWithTimeout(getV3AgentDetail(userId)),
      readWithTimeout(getV3ReferralInfo(userId))
    ]);
    if (revision !== loadRevision || route.params.id !== userId) return;
    if (userResult.status !== "fulfilled") throw userResult.reason;
    if (formal && userResult.value?.formalUsers !== true) throw new Error("正式用户查询服务尚未就绪");
    detail.value = userResult.value;
    agentProfile.value = legacyResult.status === "fulfilled" ? legacyResult.value : null;
    legacyAgentError.value = legacyResult.status !== "fulfilled";
    v3Detail.value = v3Result.status === "fulfilled" && (!formal || v3Result.value?.formalV3 === true) ? v3Result.value : null;
    v3Error.value = !v3Detail.value;
    v3Referral.value = referralResult.status === "fulfilled" && (!formal || referralResult.value?.formalV3 === true) ? referralResult.value : null;
    v3ReferralError.value = !v3Referral.value;
    remarkForm.adminRemark = detail.value.user.adminRemark || "";
    if (detail.value.user.avatarUrl) resolveCloudFileUrl(detail.value.user.avatarUrl).then((url) => {
      if (revision === loadRevision && route.params.id === userId) avatarPreview.value = url;
    }).catch(() => {});
  } catch (error) { if (revision === loadRevision && route.params.id === userId) { detail.value = null; loadError.value = friendlyError(error, "用户详情加载失败，请稍后重试"); } }
  finally { if (revision === loadRevision && route.params.id === userId) loading.value = false; }
}
async function saveRemark() {
  if (formal || savingRemark.value || !detail.value || detail.value.user._id !== route.params.id) return;
  if (remarkForm.adminRemark.trim().length > 500) return ElMessage.warning("运营备注不能超过500个字符");
  const userId = route.params.id;
  savingRemark.value = true;
  try { const result = await updateUserRemark(userId, remarkForm.adminRemark.trim()); if (route.params.id === userId && detail.value?.user._id === userId) { detail.value.user.adminRemark = result.adminRemark; ElMessage.success("运营备注已保存"); } } catch (error) { if (route.params.id === userId) ElMessage.error(friendlyError(error, "备注保存失败，请稍后重试")); } finally { savingRemark.value = false; }
}
onMounted(load);
watch(() => route.params.id, (next, previous) => { if (next && next !== previous) load(); });
</script>

<template>
  <section class="page-shell" v-loading="loading">
    <PageHeader title="用户详情" :description="detail ? `查看 ${displayName()} 的运营资料` : '正在加载用户资料'"><template #actions>
      <el-button v-if="v3Detail?.enrolled" @click="router.push({ path: '/orders', query: { buyerUserId: detail.user._id } })">全部 V3 订单</el-button>
      <el-button v-if="v3Detail?.enrolled" @click="router.push({ path: '/reward-records', query: { userId: detail.user._id } })">奖励明细</el-button>
      <el-button @click="returnToList">{{ returnToAgents ? '返回代理列表' : '返回用户列表' }}</el-button>
    </template></PageHeader>
    <template v-if="detail">
      <div class="detail-grid">
        <div>
          <div class="section-card"><div class="section-title"><h2>基本资料</h2></div><div class="user-profile"><el-avatar :size="64" :src="avatarPreview || undefined" @error="avatarPreview = ''">{{ displayName().slice(0, 1) }}</el-avatar><el-descriptions :column="2" border class="user-profile__info"><el-descriptions-item label="昵称">{{ displayName() }}</el-descriptions-item><el-descriptions-item label="手机号">{{ detail.user.phone || '-' }}</el-descriptions-item><el-descriptions-item label="注册时间">{{ formatDate(detail.user.createdAt) }}</el-descriptions-item><el-descriptions-item label="最近登录">{{ formatDate(detail.user.lastLoginAt) }}</el-descriptions-item></el-descriptions></div></div>
          <div class="section-card"><div class="section-title"><h2>最近订单</h2><span>最近 5 条</span></div><el-table v-if="detail.recentOrders.length" :data="detail.recentOrders" border><el-table-column label="订单号" min-width="170"><template #default="{ row }"><el-button link type="primary" @click="router.push('/orders/' + row._id)">{{ row.orderNo }}</el-button></template></el-table-column><el-table-column label="商品摘要" min-width="190"><template #default="{ row }">{{ orderSummary(row) }}</template></el-table-column><el-table-column label="金额" width="110"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.payAmountFen) }}</span></template></el-table-column><el-table-column label="状态" width="95"><template #default="{ row }"><OrderStatusTag :status="row.status" /></template></el-table-column><el-table-column label="时间" width="155"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column></el-table><EmptyState v-else title="暂无订单" /></div>
          <div v-if="!formal" class="section-card"><div class="section-title"><h2>收货地址</h2><span>{{ detail.addresses.length }} 条</span></div><div v-if="detail.addresses.length" class="address-list"><div v-for="address in detail.addresses" :key="address._id" class="address-item"><div class="status-line"><strong>{{ address.receiverName }}</strong><span class="muted">{{ address.maskedPhone || '-' }}</span><el-tag v-if="address.isDefault" type="success" size="small">默认地址</el-tag></div><div class="muted">{{ addressText(address) }}</div></div></div><EmptyState v-else title="暂无收货地址" /></div>
        </div>
        <div>
          <div class="section-card"><div class="section-title"><h2>订单概况</h2><span>客观订单数量</span></div><div class="user-stat-grid"><div v-for="item in statusCards" :key="item.label" class="user-stat"><span>{{ item.label }}</span><strong>{{ item.value }}</strong></div></div></div>
          <div class="section-card"><div class="section-title"><h2>运营备注</h2><span>仅管理员可见</span></div><p v-if="formal">{{ detail.user.adminRemark || "-" }}</p><el-input v-else v-model="remarkForm.adminRemark" type="textarea" :rows="6" maxlength="500" show-word-limit placeholder="例如：重点客户，客户经理小王维护" /><el-button v-if="!formal" type="primary" :loading="savingRemark" style="margin-top:14px;width:100%" @click="saveRemark">保存备注</el-button></div>
          <div class="section-card"><div class="section-title"><h2>V3 推荐关系</h2></div>
            <p v-if="v3ReferralError">V3 推荐关系暂不可用，<el-button link type="primary" @click="load">重试</el-button></p>
            <el-descriptions v-else-if="v3Referral" :column="1" border>
              <el-descriptions-item label="首次确认收货">{{ v3Referral.receiptChecked ? v3Referral.hasReceivedOrder ? '已收货' : '未收货' : '待核对' }}</el-descriptions-item>
              <el-descriptions-item v-if="v3Referral.firstReceipt" label="首次收货订单">
                <router-link :to="'/orders/' + encodeURIComponent(v3Referral.firstReceipt.orderId)">{{ v3Referral.firstReceipt.orderNo }}</router-link>
                · {{ v3Referral.firstReceipt.receivedAt ? formatDate(v3Referral.firstReceipt.receivedAt) : '时间缺失' }}
              </el-descriptions-item>
              <el-descriptions-item label="绑定状态">{{ referralStatusText[v3Referral.bindingStatus] || '待核对' }}</el-descriptions-item>
              <el-descriptions-item label="当前推荐人">
                <router-link v-if="v3Referral.referrer" :to="'/users/' + encodeURIComponent(v3Referral.referrer.userId)">{{ v3Referral.referrer.nickname }}</router-link>
                <span v-else>—</span>
              </el-descriptions-item>
              <el-descriptions-item v-if="v3Referral.referrer" label="绑定时间">{{ formatDate(v3Referral.referrer.boundAt) }}</el-descriptions-item>
              <el-descriptions-item v-if="v3Referral.candidate" label="待生效推荐人"><router-link :to="'/users/' + encodeURIComponent(v3Referral.candidate.userId)">{{ v3Referral.candidate.nickname }}</router-link></el-descriptions-item>
              <el-descriptions-item v-if="v3Referral.reason" label="原因">{{ referralReasonText[v3Referral.reason] || '来源待核对' }}</el-descriptions-item>
              <el-descriptions-item v-else-if="v3Referral.bindingStatus === 'UNBOUND'" label="原因">尚未提交上级邀请码。</el-descriptions-item>
              <el-descriptions-item v-if="Number.isInteger(v3Referral.directCount)" label="直属成员"><el-button link type="primary" @click="toggleV3DirectMembers">{{ v3Referral.directCount }} 人 · {{ directOpen ? '收起' : '查看' }}</el-button></el-descriptions-item>
            </el-descriptions>
            <div v-if="directOpen" v-loading="directLoading">
              <p v-if="referralPath.length">
                <el-button link type="primary" @click="goToReferralLevel(0)">直属成员</el-button>
                <span v-for="(member, index) in referralPath" :key="member.userId"> / <el-button link type="primary" @click="goToReferralLevel(index + 1)">{{ member.nickname }}</el-button></span>
              </p>
              <p v-if="directError">{{ directError }} <el-button link type="primary" @click="loadV3DirectMembers">重试</el-button></p>
              <el-table v-else-if="directRows.length" :data="directRows">
                <el-table-column label="成员" min-width="110"><template #default="{ row }"><el-button v-if="!row.syntheticTestMember" link type="primary" @click="router.push('/users/' + row.userId)">{{ row.nickname }}</el-button><span v-else>{{ row.nickname }}</span></template></el-table-column>
                <el-table-column label="等级" min-width="85"><template #default="{ row }">{{ agentLevelText(row.identityLevel) }}</template></el-table-column>
                <el-table-column label="绑定时间" min-width="150"><template #default="{ row }">{{ formatDate(row.boundAt) }}</template></el-table-column>
                <el-table-column label="下级" width="94"><template #default="{ row }"><el-button v-if="!row.syntheticTestMember" link type="primary" @click="browseDownline(row)">查看下级</el-button></template></el-table-column>
              </el-table>
              <p v-else-if="!directLoading">{{ referralPath.length ? '该成员暂无下级' : '暂无直属成员' }}</p>
              <el-pagination v-if="!directError && directTotal > 20" v-model:current-page="directPage" layout="prev, pager, next" :total="directTotal" :page-size="20" @current-change="loadV3DirectMembers" />
            </div>
          </div>
          <div class="section-card"><div class="section-title"><h2>历史推荐关系</h2><span>旧系统记录，不代表 V3 推荐关系</span></div><el-descriptions :column="1" border>
            <el-descriptions-item label="邀请码">{{ detail.referral.inviteCode || '-' }}</el-descriptions-item>
            <el-descriptions-item label="推荐人"><el-button v-if="detail.referral.referrer" link type="primary" @click="openReferrer">{{ detail.referral.referrer.nickname }}</el-button><span v-else>未绑定</span></el-descriptions-item>
            <el-descriptions-item v-if="detail.referral.referrer" label="绑定时间">{{ formatDate(detail.referral.referrer.boundAt) }}</el-descriptions-item>
            <el-descriptions-item v-if="detail.referral.candidate" label="候选推荐人">{{ detail.referral.candidate.nickname }}，有效至 {{ formatDate(detail.referral.candidate.expiresAt) }}</el-descriptions-item>
            <el-descriptions-item label="直属推荐人数"><el-button link type="primary" @click="viewDirectReferrals">{{ detail.referral.directCount }} 人</el-button></el-descriptions-item>
          </el-descriptions></div>
          <div class="section-card"><div class="section-title"><h2>V3 身份与成长</h2><span>已处理数据</span></div>
            <p v-if="v3Error">V3 资料加载失败，<el-button link type="primary" @click="load">重试</el-button></p>
            <p v-else-if="!v3Detail || !v3Detail.enrolled">尚未建立 V3 会员身份</p>
            <el-descriptions v-else :column="1" border><el-descriptions-item label="V3 身份等级">{{ agentLevelText(v3Detail.identityLevel) }}</el-descriptions-item><el-descriptions-item label="终身累计业绩 L"><span class="money">¥{{ fenToYuan(v3Detail.lifetimePerformanceFen) }}</span></el-descriptions-item></el-descriptions>
            <el-button v-if="!formal || v3Detail?.enrolled" type="primary" plain style="margin-top:14px;width:100%" @click="router.push('/agents/' + detail.user._id)">查看 V3 代理详情</el-button>
          </div>
          <div v-if="!formal && (agentProfile || legacyAgentError)" class="section-card"><div class="section-title"><h2>历史代理信息</h2><span>旧系统记录，不代表 V3 等级或业绩</span></div><p v-if="legacyAgentError">历史资料加载失败，<el-button link type="primary" @click="load">重试</el-button></p><el-descriptions v-else :column="1" border><el-descriptions-item label="历史身份等级">{{ agentLevelText(agentProfile.user.identityLevel) }}</el-descriptions-item><el-descriptions-item label="历史季度结算等级">{{ agentLevelText(agentProfile.user.settlementLevel) }}</el-descriptions-item><el-descriptions-item label="历史累计团队业绩"><span class="money">¥{{ fenToYuan(agentProfile.user.cumulativeTeamPerformanceFen) }}</span></el-descriptions-item></el-descriptions></div>
          <div class="section-card"><el-collapse><el-collapse-item title="系统信息" name="system"><el-descriptions :column="1" size="small"><el-descriptions-item label="用户标识">{{ detail.systemInfo.maskedOpenid || '-' }}</el-descriptions-item></el-descriptions></el-collapse-item></el-collapse></div>
        </div>
      </div>
    </template>
    <el-alert v-else-if="!loading && loadError" :title="loadError" type="error" :closable="false" show-icon><el-button link type="primary" @click="load">重试</el-button></el-alert>
  </section>
</template>
