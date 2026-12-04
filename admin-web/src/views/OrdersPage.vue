<script setup>
import { onMounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import OrderStatusTag from "../components/OrderStatusTag.vue";
import EmptyState from "../components/EmptyState.vue";
import { listOrders, listPendingV3Tasks, shipOrder } from "../services/order";
import { adminEnvironment } from "../config/environment";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const router = useRouter();
const route = useRoute();
const rows = ref([]);
const formalOrder = adminEnvironment.valid && adminEnvironment.environmentName === "production";
const testOrder = adminEnvironment.valid && adminEnvironment.environmentName === "test";
const loading = ref(false);
const loadError = ref("");
const total = ref(0);
const shipDialog = ref(false);
const submitting = ref(false);
const selectedOrder = ref(null);
const shipping = reactive({ company: "", trackingNo: "" });
const tasksOpen = ref(false), tasksLoading = ref(false), tasksError = ref(""), tasks = ref([]), tasksPage = ref(1), tasksTotal = ref(0);
const taskNames = { LIFETIME: "终身业绩", DIRECT_RECRUIT: "合格直属", DIRECT_SIMULATION: "模拟直属奖励", NATIONAL_SIMULATION: "模拟全国销售", MARKET_SIMULATION: "模拟市场" };
const taskErrorDescriptions = {
  V3_L_MEMBER_INVALID: "终身业绩的会员身份凭证或生效时间异常，请联系管理员核对。",
  V3_DIRECT_BENEFICIARY_INVALID: "模拟直属奖励的会员身份凭证或生效时间异常，请联系管理员核对。",
  V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED: "代理自购涉及非直属同级祖先的市场归属，任务暂时隔离，请核实具体关系。"
};
let tasksRevision = 0;
async function loadTasks() {
  if (!testOrder || filters.historyOnly) return;
  const revision = ++tasksRevision;
  tasksLoading.value = true; tasksError.value = "";
  try {
    const result = await listPendingV3Tasks({ page: tasksPage.value, pageSize: 20 });
    if (revision !== tasksRevision) return;
    tasks.value = result.list || []; tasksTotal.value = result.total || 0;
  } catch (error) {
    if (revision !== tasksRevision) return;
    tasks.value = []; tasksTotal.value = 0; tasksError.value = friendlyError(error, "经济待办加载失败");
  } finally { if (revision === tasksRevision) tasksLoading.value = false; }
}
function toggleTasks() { tasksOpen.value = !tasksOpen.value; if (tasksOpen.value) { tasksPage.value = 1; loadTasks(); } }
const filters = reactive({ keyword: "", status: "", economicDomain: "", buyerUserId: "", historyOnly: false, receiptDue: false, page: 1, pageSize: 10 });
const statuses = [{ value: "", label: "全部状态" }, { value: "PENDING_PAYMENT", label: "待付款" }, { value: "PAYMENT_REVIEW", label: "付款审核中" }, { value: "PAID", label: "待发货" }, { value: "REFUND_REVIEW", label: "退款审核中" }, { value: "REFUND_PENDING", label: "待实际退款" }, { value: "SHIPPED", label: "待收货" }, { value: "RECEIVED", label: "已完成" }, { value: "REFUNDED", label: "已退款" }, { value: "CLOSED", label: "已关闭" }];

function applyQuery() {
  filters.historyOnly = route.query.history === "1";
  filters.status = String(route.query.status || "");
  filters.keyword = String(route.query.keyword || "");
  filters.buyerUserId = !filters.historyOnly && typeof route.query.buyerUserId === "string" ? route.query.buyerUserId : "";
  filters.economicDomain = !filters.historyOnly && (route.query.economicDomain === "V3" || filters.buyerUserId) ? "V3" : "";
  filters.receiptDue = false;
}
function orderRowClass({ row }) { return row.economicDomain === "V3" && row.status === "PAID" ? "is-pending-shipment" : ""; }
let loadRevision = 0;
async function load() {
  const revision = ++loadRevision;
  loading.value = true;
  loadError.value = "";
  try {
    const result = await listOrders({ keyword: filters.keyword.trim(), status: filters.status, economicDomain: filters.economicDomain,
      ...(filters.buyerUserId ? { buyerUserId: filters.buyerUserId } : {}),
      historyOnly: filters.historyOnly, receiptDue: filters.receiptDue, page: filters.page, pageSize: filters.pageSize });
    if (revision !== loadRevision) return;
    if (formalOrder && (result.formalOrder !== true || result.historyOnly !== filters.historyOnly)) {
      throw new Error("正式订单服务未返回对应范围，请联系管理员核对部署配置");
    }
    if (filters.economicDomain === "V3" && result.economicDomain !== "V3") throw new Error("订单服务尚未支持 V3 筛选，请更新测试环境云函数");
    if (filters.receiptDue && result.receiptDue !== true) throw new Error("订单服务尚未支持到期收货筛选，请更新测试环境云函数");
    if (filters.historyOnly && result.historyOnly !== true) throw new Error("当前订单服务尚未开放历史订单查询");
    rows.value = result.list || [];
    total.value = result.total || 0;
  } catch (error) {
    if (revision !== loadRevision) return;
    rows.value = [];
    total.value = 0;
    loadError.value = friendlyError(error, "订单加载失败，请稍后重试");
  } finally {
    if (revision === loadRevision) loading.value = false;
  }
}
function query() { filters.page = 1; load(); }
function reset() {
  Object.assign(filters, { keyword: "", status: "", economicDomain: "", buyerUserId: "", receiptDue: false, page: 1 });
  router.replace({ path: "/orders", query: filters.historyOnly ? { history: "1" } : {} });
  load();
}
function switchOrderScope() {
  router.replace({ path: "/orders", query: filters.historyOnly ? {} : { history: "1" } });
}
function showDueReceipts() {
  if (filters.historyOnly || filters.buyerUserId) return;
  Object.assign(filters, { keyword: "", status: "SHIPPED", economicDomain: "V3", receiptDue: true, page: 1 });
  load();
}
function orderSummary(row) { return (row.items || []).map((item) => `${item.name} ×${item.quantity}`).join("、") || "-"; }
function openShip(row) { if (submitting.value || filters.historyOnly) return; selectedOrder.value = row; Object.assign(shipping, { company: "", trackingNo: "" }); shipDialog.value = true; }
async function confirmShip() {
  if (submitting.value || !selectedOrder.value) return;
  if (!shipping.company.trim() || !shipping.trackingNo.trim()) return ElMessage.warning("请填写物流公司和物流单号");
  submitting.value = true;
  try {
    await shipOrder({ orderId: selectedOrder.value._id, company: shipping.company.trim(), trackingNo: shipping.trackingNo.trim() });
    shipDialog.value = false; ElMessage.success("发货成功"); await load();
  } catch (error) {
    if (!error?.functionName || error.code === "INTERNAL_ERROR") {
      shipDialog.value = false;
      ElMessage.warning("发货结果尚未确定，正在刷新订单；请核对物流信息后再操作。");
      await load();
    } else ElMessage.error(friendlyError(error));
  } finally { submitting.value = false; }
}
watch(() => route.query, () => { applyQuery(); filters.page = 1; shipDialog.value = false; selectedOrder.value = null; load(); }, { deep: true });
onMounted(() => { applyQuery(); load(); });
</script>

<template>
  <section class="page-shell">
    <PageHeader :title="filters.historyOnly ? '历史订单与退款' : '订单管理'" description="按订单号、收货人或手机号搜索。">
      <template #actions><el-button v-if="formalOrder || filters.historyOnly" :disabled="submitting" @click="switchOrderScope">{{ filters.historyOnly ? '返回 V3 订单' : '查看历史订单' }}</el-button></template>
    </PageHeader>
    <el-alert v-if="filters.buyerUserId" type="info" :closable="false" title="当前仅显示所选会员的 V3 订单">
      <router-link :to="{ path: '/users/' + encodeURIComponent(filters.buyerUserId) }">返回会员详情</router-link>
    </el-alert>
    <el-alert v-if="filters.historyOnly" title="历史订单和退款记录仅供查询。" type="info" :closable="false" show-icon />
    <el-alert v-else title="V3 收货" description="会员收到商品后可主动确认；未确认的订单发货满七天后由定时任务处理。" type="info" :closable="false" show-icon style="margin-bottom:16px" />
    <div v-if="testOrder && !filters.historyOnly" class="section-card">
      <el-button @click="toggleTasks">{{ tasksOpen ? '收起经济待办' : '查看经济待办' }}</el-button>
      <template v-if="tasksOpen">
        <p>已收货订单可能包含多项待办；点击订单可核对并重试。模拟奖励不可提现。</p>
        <el-alert v-if="tasksError" :title="tasksError" type="error" :closable="false" show-icon><el-button link @click="loadTasks">重试</el-button></el-alert>
        <el-table v-else v-loading="tasksLoading" :data="tasks" border>
          <el-table-column label="任务" min-width="150"><template #default="{ row }">{{ taskNames[row.kind] || row.kind || '未知任务' }}</template></el-table-column>
          <el-table-column label="订单" min-width="190"><template #default="{ row }"><el-button v-if="row.orderId" link type="primary" @click="router.push('/orders/' + encodeURIComponent(row.orderId))">{{ row.orderId }}</el-button><span v-else>来源异常</span></template></el-table-column>
          <el-table-column prop="attempts" label="尝试次数" width="100" />
          <el-table-column label="最近错误" min-width="250"><template #default="{ row }"><div v-if="taskErrorDescriptions[row.lastErrorCode]">{{ taskErrorDescriptions[row.lastErrorCode] }}</div><span>{{ row.lastErrorCode || '尚未记录' }}</span></template></el-table-column>
          <el-table-column label="创建时间（北京时间）" width="175"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
        </el-table>
        <el-pagination v-if="!tasksError" v-model:current-page="tasksPage" background layout="total, prev, pager, next" :page-size="20" :total="tasksTotal" @current-change="loadTasks" />
      </template>
    </div>
    <div class="toolbar-card"><div class="toolbar">
      <el-input v-model="filters.keyword" class="toolbar__grow" :disabled="filters.receiptDue" clearable placeholder="订单号 / 收货人 / 手机号" @keyup.enter="query" />
      <el-select v-model="filters.status" :disabled="filters.receiptDue" placeholder="全部状态" style="width:150px">
        <el-option v-for="item in statuses" :key="item.value" :label="item.label" :value="item.value" />
        <el-option v-if="filters.historyOnly" label="全部退款记录" value="REFUND" />
      </el-select>
      <div class="toolbar__actions"><el-button type="primary" @click="query">查询</el-button><el-button v-if="!filters.historyOnly && !filters.buyerUserId" @click="showDueReceipts">到期收货</el-button><el-button @click="reset">重置</el-button></div>
    </div></div>
    <el-alert v-if="filters.receiptDue" title="显示发货满七天的 V3 待收货订单；实际处理仍由服务端再次核验。" type="info" :closable="false" show-icon />
    <el-alert v-if="!formalOrder && filters.economicDomain === 'V3'" title="当前仅显示 V3 订单；点击重置可查看全部历史订单。" type="info" :closable="false" show-icon />
    <div class="section-card" v-loading="loading">
      <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" show-icon><el-button link @click="load">重试</el-button></el-alert>
      <el-table v-else-if="rows.length" :data="rows" row-key="_id" border :row-class-name="orderRowClass">
        <el-table-column label="订单号" min-width="180"><template #default="{ row }"><el-button link type="primary" @click="router.push('/orders/' + row._id)">{{ row.orderNo }}</el-button></template></el-table-column>
        <el-table-column label="下单时间" width="155"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
        <el-table-column label="发货时间（北京时间）" width="175"><template #default="{ row }">{{ row.shippedAt ? formatDate(row.shippedAt) : '-' }}</template></el-table-column>
        <el-table-column prop="receiverName" label="收货人" width="100" />
        <el-table-column prop="maskedPhone" label="手机号" width="125" />
        <el-table-column label="商品摘要" min-width="190"><template #default="{ row }"><span class="order-summary">{{ orderSummary(row) }}</span></template></el-table-column>
        <el-table-column prop="totalQuantity" label="件数" width="70" />
        <el-table-column label="应付金额" width="110"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.payAmountFen) }}</span></template></el-table-column>
        <el-table-column label="状态" width="95"><template #default="{ row }"><div class="status-line"><OrderStatusTag :status="row.status" /><span v-if="row.paymentExpired" class="pending-label">已超时</span><span v-else-if="row.economicDomain === 'V3' && row.status === 'PAID'" class="pending-label">待处理</span></div></template></el-table-column>
        <el-table-column label="操作" width="180" fixed="right"><template #default="{ row }">
          <el-button v-if="!filters.historyOnly && row.economicDomain === 'V3' && row.status === 'PAYMENT_REVIEW'" type="warning" link @click="router.push('/orders/' + row._id)">{{ testOrder ? '查看付款申报' : '查看并核款' }}</el-button>
          <el-button v-if="!filters.historyOnly && row.economicDomain === 'V3' && row.status === 'PAID'" type="primary" link @click="openShip(row)">发货</el-button>
          <el-button link type="primary" @click="router.push('/orders/' + row._id)">详情</el-button>
        </template></el-table-column>
      </el-table>
      <EmptyState v-else title="暂无订单" description="调整筛选条件后再试，或等待商城产生新订单。" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[10, 20, 50]" :total="total" @current-change="load" @size-change="query" /></div>
    </div>
    <el-dialog v-model="shipDialog" title="填写发货信息" width="480px" :show-close="!submitting" :close-on-click-modal="!submitting" :close-on-press-escape="!submitting"><el-alert title="订单状态将更新为待收货，请确认物流信息无误。" type="info" :closable="false" style="margin-bottom:18px" /><el-form label-position="top"><el-form-item label="物流公司 *"><el-input v-model="shipping.company" placeholder="请输入物流公司" /></el-form-item><el-form-item label="物流单号 *"><el-input v-model="shipping.trackingNo" placeholder="请输入物流单号" /></el-form-item></el-form><template #footer><el-button :disabled="submitting" @click="shipDialog=false">取消</el-button><el-button type="primary" :loading="submitting" @click="confirmShip">确认发货</el-button></template></el-dialog>
  </section>
</template>
