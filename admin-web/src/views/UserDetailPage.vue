<script setup>
import { computed, onMounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import OrderStatusTag from "../components/OrderStatusTag.vue";
import EmptyState from "../components/EmptyState.vue";
import { getUserDetail, updateUserRemark } from "../services/user";
import { getAgentDetail } from "../services/agent";
import { agentLevelText } from "../utils/agent-level";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const route = useRoute();
const router = useRouter();
const loading = ref(true);
const savingRemark = ref(false);
const detail = ref(null);
const avatarPreview = ref("");
const agentProfile = ref(null);
const remarkForm = reactive({ adminRemark: "" });
const statusCards = computed(() => detail.value ? [
  { label: "订单总数", value: detail.value.orderSummary.total },
  { label: "待付款", value: detail.value.orderSummary.pendingPayment },
  { label: "待发货", value: detail.value.orderSummary.paid },
  { label: "待收货", value: detail.value.orderSummary.shipped },
  { label: "已完成", value: detail.value.orderSummary.received }
] : []);

function displayName() { return detail.value && detail.value.user.nickname || "微信用户"; }
function addressText(address) { return [address.province, address.city, address.district, address.detailAddress].filter(Boolean).join(" "); }
function orderSummary(order) { return (order.items || []).map((item) => `${item.name} ×${item.quantity}`).join("、") || "-"; }
function openReferrer() { if (detail.value && detail.value.referral && detail.value.referral.referrer) router.push("/users/" + detail.value.referral.referrer.userId); }
function viewDirectReferrals() { if (detail.value) router.push({ path: "/users", query: { referrerUserId: detail.value.user._id } }); }
async function load() {
  loading.value = true;
  try {
    detail.value = await getUserDetail(route.params.id);
    agentProfile.value = await getAgentDetail(route.params.id);
    remarkForm.adminRemark = detail.value.user.adminRemark || "";
    avatarPreview.value = detail.value.user.avatarUrl ? await resolveCloudFileUrl(detail.value.user.avatarUrl).catch(() => "") : "";
  } catch (error) { detail.value = null; agentProfile.value = null; ElMessage.error(friendlyError(error, "用户详情加载失败，请稍后重试")); } finally { loading.value = false; }
}
async function saveRemark() {
  if (remarkForm.adminRemark.trim().length > 500) return ElMessage.warning("运营备注不能超过500个字符");
  savingRemark.value = true;
  try { const result = await updateUserRemark(route.params.id, remarkForm.adminRemark.trim()); detail.value.user.adminRemark = result.adminRemark; ElMessage.success("运营备注已保存"); } catch (error) { ElMessage.error(friendlyError(error, "备注保存失败，请稍后重试")); } finally { savingRemark.value = false; }
}
onMounted(load);
watch(() => route.params.id, (next, previous) => { if (next && next !== previous) load(); });
</script>

<template>
  <section class="page-shell" v-loading="loading">
    <PageHeader title="用户详情" :description="detail ? `查看 ${displayName()} 的运营资料` : '正在加载用户资料'"><template #actions><el-button @click="router.push({ path: '/users', query: route.query })">返回用户列表</el-button></template></PageHeader>
    <template v-if="detail">
      <div class="detail-grid">
        <div>
          <div class="section-card"><div class="section-title"><h2>基本资料</h2></div><div class="user-profile"><el-avatar :size="64" :src="avatarPreview || undefined" @error="avatarPreview = ''">{{ displayName().slice(0, 1) }}</el-avatar><el-descriptions :column="2" border class="user-profile__info"><el-descriptions-item label="昵称">{{ displayName() }}</el-descriptions-item><el-descriptions-item label="手机号">{{ detail.user.phone || '-' }}</el-descriptions-item><el-descriptions-item label="注册时间">{{ formatDate(detail.user.createdAt) }}</el-descriptions-item><el-descriptions-item label="最近登录">{{ formatDate(detail.user.lastLoginAt) }}</el-descriptions-item></el-descriptions></div></div>
          <div class="section-card"><div class="section-title"><h2>最近订单</h2><span>最近 5 条</span></div><el-table v-if="detail.recentOrders.length" :data="detail.recentOrders" border><el-table-column label="订单号" min-width="170"><template #default="{ row }"><el-button link type="primary" @click="router.push('/orders/' + row._id)">{{ row.orderNo }}</el-button></template></el-table-column><el-table-column label="商品摘要" min-width="190"><template #default="{ row }">{{ orderSummary(row) }}</template></el-table-column><el-table-column label="金额" width="110"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.payAmountFen) }}</span></template></el-table-column><el-table-column label="状态" width="95"><template #default="{ row }"><OrderStatusTag :status="row.status" /></template></el-table-column><el-table-column label="时间" width="155"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column></el-table><EmptyState v-else title="暂无订单" /></div>
          <div class="section-card"><div class="section-title"><h2>收货地址</h2><span>{{ detail.addresses.length }} 条</span></div><div v-if="detail.addresses.length" class="address-list"><div v-for="address in detail.addresses" :key="address._id" class="address-item"><div class="status-line"><strong>{{ address.receiverName }}</strong><span class="muted">{{ address.maskedPhone || '-' }}</span><el-tag v-if="address.isDefault" type="success" size="small">默认地址</el-tag></div><div class="muted">{{ addressText(address) }}</div></div></div><EmptyState v-else title="暂无收货地址" /></div>
        </div>
        <div>
          <div class="section-card"><div class="section-title"><h2>订单概况</h2><span>客观订单数量</span></div><div class="user-stat-grid"><div v-for="item in statusCards" :key="item.label" class="user-stat"><span>{{ item.label }}</span><strong>{{ item.value }}</strong></div></div></div>
          <div class="section-card"><div class="section-title"><h2>运营备注</h2><span>仅管理员可见</span></div><el-input v-model="remarkForm.adminRemark" type="textarea" :rows="6" maxlength="500" show-word-limit placeholder="例如：重点客户，客户经理小王维护" /><el-button type="primary" :loading="savingRemark" style="margin-top:14px;width:100%" @click="saveRemark">保存备注</el-button></div>
          <div class="section-card"><div class="section-title"><h2>推荐关系</h2><span>仅查看，不支持人工修改</span></div><el-descriptions :column="1" border>
            <el-descriptions-item label="邀请码">{{ detail.referral.inviteCode || '-' }}</el-descriptions-item>
            <el-descriptions-item label="推荐人"><el-button v-if="detail.referral.referrer" link type="primary" @click="openReferrer">{{ detail.referral.referrer.nickname }}</el-button><span v-else>未绑定</span></el-descriptions-item>
            <el-descriptions-item v-if="detail.referral.referrer" label="绑定时间">{{ formatDate(detail.referral.referrer.boundAt) }}</el-descriptions-item>
            <el-descriptions-item v-if="detail.referral.candidate" label="候选推荐人">{{ detail.referral.candidate.nickname }}，有效至 {{ formatDate(detail.referral.candidate.expiresAt) }}</el-descriptions-item>
            <el-descriptions-item label="直属推荐人数"><el-button link type="primary" @click="viewDirectReferrals">{{ detail.referral.directCount }} 人</el-button></el-descriptions-item>
          </el-descriptions></div>
          <div v-if="agentProfile" class="section-card"><div class="section-title"><h2>代理信息</h2><span>仅显示销售业绩，不代表收益</span></div><el-descriptions :column="1" border><el-descriptions-item label="身份等级">{{ agentLevelText(agentProfile.user.identityLevel) }}</el-descriptions-item><el-descriptions-item label="本季度结算等级">{{ agentLevelText(agentProfile.user.settlementLevel) }}</el-descriptions-item><el-descriptions-item label="累计团队业绩"><span class="money">¥{{ fenToYuan(agentProfile.user.cumulativeTeamPerformanceFen) }}</span></el-descriptions-item></el-descriptions><el-button type="primary" plain style="margin-top:14px;width:100%" @click="router.push('/agents/' + detail.user._id)">查看代理详情</el-button></div>
          <div class="section-card"><el-collapse><el-collapse-item title="系统信息" name="system"><el-descriptions :column="1" size="small"><el-descriptions-item label="用户标识">{{ detail.systemInfo.maskedOpenid || '-' }}</el-descriptions-item></el-descriptions></el-collapse-item></el-collapse></div>
        </div>
      </div>
    </template>
    <el-empty v-else-if="!loading" description="用户不存在或无法访问" />
  </section>
</template>
