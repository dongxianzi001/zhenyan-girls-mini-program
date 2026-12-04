<script setup>
import { onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import OrderStatusTag from "../components/OrderStatusTag.vue";
import OrderAfterSales from "../components/OrderAfterSales.vue";
import { registerUnpaidAcceptance, confirmPayment, confirmFormalPayment, getOrder, processV3DueReceipt, rejectPaymentDeclaration, rejectFormalPaymentDeclaration, shipOrder } from "../services/order";
import { listV3SimulatedDirectRewards, listV3SimulatedTeamRewards } from "../services/reward";
import { agentLevelText } from "../utils/agent-level";
import { fenToYuan, yuanToFen } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { adminEnvironment } from "../config/environment";

const route = useRoute();
const router = useRouter();
const loading = ref(true);
const loadError = ref(false);
const submitting = ref(false);
const detail = ref(null);
const v3ReceiptResult = ref(null);
const proofUrl = ref("");
const proofLoading = ref(false);
const directOpen = ref(false), directLoading = ref(false), directError = ref(""), directRows = ref([]), directPage = ref(1), directTotal = ref(0);
let directRevision = 0;
const teamOpen = ref(false), teamLoading = ref(false), teamError = ref(""), teamRows = ref([]), teamPage = ref(1), teamTotal = ref(0);
let teamRevision = 0;
const v3Tasks = [
  ["lifetime", "终身业绩来源"], ["directRecruit", "合格直属来源"], ["directSimulation", "模拟直属奖励"],
  ["nationalSimulation", "模拟全国销售来源"], ["marketSimulation", "模拟市场来源"], ["marketFormal", "正式团队奖励来源"]
];
const taskKindLabels = { LIFETIME: "终身业绩来源", DIRECT_RECRUIT: "合格直属来源", DIRECT_SIMULATION: "模拟直属奖励", NATIONAL_SIMULATION: "模拟全国销售来源", MARKET_SIMULATION: "模拟市场来源", MARKET_FORMAL: "正式团队奖励来源" };
const taskErrors = {
  V3_L_MEMBER_INVALID: "终身业绩的会员身份凭证或生效时间异常，请联系管理员核对",
  V3_DIRECT_BENEFICIARY_INVALID: "模拟直属奖励的会员身份凭证或生效时间异常，请联系管理员核对",
  V3_GRADE_MONTH_INCOMPLETE: "月度晋级尚未完成，请联系管理员核对",
  V3_GRADE_HISTORY_UNVERIFIED: "会员等级历史尚未核验，请联系管理员核对",
  V3_MARKET_COMPLEX_UNRESOLVED: "推荐市场嵌套规则待确认，暂不能计算",
  V3_MARKET_AGENT_SELF_PURCHASE_UNRESOLVED: "代理自购涉及非直属同级祖先，市场归属待确认，暂不能计算",
  V3_MARKET_TASK_MISSING: "历史收货来源缺少市场待办，请联系管理员核对",
  V3_TASK_INVALID: "经济待办数据异常，请联系管理员核对",
  V3_TASK_UPDATE_FAILED: "待办状态更新失败，请稍后重试"
};
function taskResultText(task) {
  if (task?.success) return "已处理";
  const code = task?.code || "未知";
  const message = taskErrors[code] ? `未完成：${taskErrors[code]}（${code}）` : `未完成（${code}）`;
  return task?.failureRecorded === false ? `${message}；失败信息未写入待办，请记录错误并联系管理员` : message;
}
const shipping = reactive({ company: "", trackingNo: "" });
let loadRequest = 0;
let loadedOrderId = "";
let active = true;
let proofRequest = 0;

function isCurrent(orderId, request) { return active && route.params.id === orderId && request === loadRequest && loadedOrderId === orderId; }
function isTestOrder(orderDetail) {
  const order = orderDetail?.order;
  return adminEnvironment.valid && adminEnvironment.environmentName === "test"
    && order?.economicDomain === "V3" && order.fundDomain !== "FORMAL" && order.isTestData !== false
    && orderDetail.formalOrder !== true && orderDetail.formalPaymentReview !== true;
}
function canReviewPayment(orderDetail) {
  const order = orderDetail?.order;
  if (!adminEnvironment.valid || order?.economicDomain !== "V3" || order.status !== "PAYMENT_REVIEW") return false;
  if (adminEnvironment.environmentName === "production") {
    return orderDetail.formalOrder === true && orderDetail.formalPaymentReview === true
      && order.fundDomain === "FORMAL" && order.isTestData === false;
  }
  return isTestOrder(orderDetail);
}
async function excludeUnpaidAcceptance() {
  if (submitting.value || !detail.value?.canRegisterUnpaidAcceptance) return;
  submitting.value = true;
  try {
    await ElMessageBox.confirm("仅登记这笔经核实未实际付款的验收单，从全国销售额排除 450 元。保留库存及履约记录。", "登记未付款验收单", { type: "warning" });
    await registerUnpaidAcceptance();
    await load();
    ElMessage.success("已登记未付款验收单");
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "登记失败，请重新核对账期及来源"));
  } finally { submitting.value = false; }
}
async function loadDirectSources() {
  if (!isTestOrder(detail.value) || detail.value.order.status !== "RECEIVED") return;
  const orderId = loadedOrderId, request = loadRequest, revision = ++directRevision;
  const eventId = `ORDER_RECEIVED:${orderId}`;
  let timer;
  directLoading.value = true; directError.value = "";
  try {
    const result = await Promise.race([
      listV3SimulatedDirectRewards({ eventId, page: directPage.value, pageSize: 10 }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("模拟来源读取超时，请重试")), 12000); })
    ]);
    if (!isCurrent(orderId, request) || revision !== directRevision) return;
    if (result.eventId !== eventId) throw new Error("模拟奖励服务未支持按订单筛选，请更新 TEST 服务");
    directRows.value = result.list || []; directTotal.value = result.total || 0;
  } catch (error) { if (isCurrent(orderId, request) && revision === directRevision) directError.value = friendlyError(error, "模拟来源加载失败"); }
  finally { clearTimeout(timer); if (isCurrent(orderId, request) && revision === directRevision) directLoading.value = false; }
}
function toggleDirectSources() {
  directOpen.value = !directOpen.value;
  if (directOpen.value) { directPage.value = 1; loadDirectSources(); }
  else { directRevision++; directLoading.value = false; }
}
async function loadTeamSources() {
  if (!isTestOrder(detail.value) || detail.value.order.status !== "RECEIVED") return;
  const orderId = loadedOrderId, request = loadRequest, revision = ++teamRevision;
  const eventId = `ORDER_RECEIVED:${orderId}`;
  let timer;
  teamLoading.value = true; teamError.value = "";
  try {
    const result = await Promise.race([
      listV3SimulatedTeamRewards({ eventId, page: teamPage.value, pageSize: 10 }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("模拟来源读取超时，请重试")), 12000); })
    ]);
    if (!isCurrent(orderId, request) || revision !== teamRevision) return;
    if (result.eventId !== eventId) throw new Error("模拟奖励服务未支持按订单筛选，请更新 TEST 服务");
    teamRows.value = result.list || []; teamTotal.value = result.total || 0;
  } catch (error) { if (isCurrent(orderId, request) && revision === teamRevision) teamError.value = friendlyError(error, "模拟来源加载失败"); }
  finally { clearTimeout(timer); if (isCurrent(orderId, request) && revision === teamRevision) teamLoading.value = false; }
}
function toggleTeamSources() {
  teamOpen.value = !teamOpen.value;
  if (teamOpen.value) { teamPage.value = 1; loadTeamSources(); }
  else { teamRevision++; teamLoading.value = false; }
}
async function load() {
  const orderId = route.params.id;
  const request = ++loadRequest;
  directRevision++; directOpen.value = false; directLoading.value = false; directError.value = ""; directRows.value = []; directPage.value = 1; directTotal.value = 0;
  teamRevision++; teamOpen.value = false; teamLoading.value = false; teamError.value = ""; teamRows.value = []; teamPage.value = 1; teamTotal.value = 0;
  proofRequest++; proofLoading.value = false;
  loading.value = true; loadError.value = false; detail.value = null; loadedOrderId = ""; proofUrl.value = "";
  try { const result = await getOrder(orderId); if (active && route.params.id === orderId && request === loadRequest) { detail.value = result; loadedOrderId = orderId; } }
  catch (error) { if (active && route.params.id === orderId && request === loadRequest) { loadError.value = true; ElMessage.error(friendlyError(error, "订单详情加载失败，请稍后重试")); } }
  finally { if (active && route.params.id === orderId && request === loadRequest) loading.value = false; }
}
async function showPaymentProof() {
  if (proofLoading.value || loading.value || loadedOrderId !== route.params.id) return;
  const orderId = loadedOrderId, request = loadRequest;
  const order = detail.value?.order;
  const fileId = order?.paymentDeclaration?.proofImage;
  const { valid, environmentName, envId } = adminEnvironment;
  if (!valid || !envId || typeof fileId !== "string" || !fileId.startsWith(`cloud://${envId}.`)) {
    return ElMessage.error("付款凭证地址不可用");
  }
  if (environmentName === "production") {
    const path = fileId.slice(fileId.indexOf("/", "cloud://".length));
    const prefix = `/payment-proofs/${orderId}/`;
    if (detail.value.formalOrder !== true || order.economicDomain !== "V3" || order.fundDomain !== "FORMAL" || order.isTestData !== false
      || !path.startsWith(prefix) || !/^[a-z0-9][a-z0-9_-]*\.[a-z0-9]+$/i.test(path.slice(prefix.length))) {
      return ElMessage.error("付款凭证地址不可用");
    }
  }
  const proofRevision = ++proofRequest;
  proofLoading.value = true;
  let timeout;
  try {
    const url = await Promise.race([
      resolveCloudFileUrl(fileId),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("PROOF_TIMEOUT")), 12000); })
    ]);
    if (isCurrent(orderId, request)) proofUrl.value = url;
  } catch (error) { if (isCurrent(orderId, request)) ElMessage.error("付款凭证加载失败，请重试"); }
  finally { clearTimeout(timeout); if (proofRevision === proofRequest) proofLoading.value = false; }
}
async function confirmIncomingPayment() {
  if (submitting.value || loading.value || loadedOrderId !== route.params.id) return;
  if (!canReviewPayment(detail.value)) return ElMessage.warning("当前订单不可核款，请刷新并核对订单状态。");
  if (!detail.value?.paymentReviewVersion) return ElMessage.warning("付款审核凭证缺失或服务未配套更新，请联系管理员核对。");
  const orderId = loadedOrderId, request = loadRequest, version = detail.value?.paymentReviewVersion; submitting.value = true;
  const formal = detail.value.formalPaymentReview === true;
  let sent = false;
  try {
    if (formal) {
      const amount = await ElMessageBox.prompt("请查看收款渠道记录，填写实际到账金额（元）。", "核对实际到账", {
        inputValidator: (value) => Number.isSafeInteger(yuanToFen(value)) && yuanToFen(value) > 0 || "请输入有效金额"
      });
      if (!isCurrent(orderId, request)) return;
      const bankDate = await ElMessageBox.prompt("请按银行回单填写实际到账日期（北京时间，YYYY-MM-DD）。", "核对银行到账日", {
        inputPattern: /^20\d{2}-\d{2}-\d{2}$/, inputErrorMessage: "请填写 YYYY-MM-DD 格式的日期"
      });
      if (!isCurrent(orderId, request)) return;
      const voucher = await ElMessageBox.prompt("填写可供复查的原始银行回单编号或银行对账单归档索引。", "银行核款凭据", {
        inputValidator: value => Boolean(value?.trim()) && value.trim().length <= 160 || "请输入原始凭据编号"
      });
      if (!isCurrent(orderId, request)) return;
      const reference = await ElMessageBox.prompt("请填写收款渠道中的交易单号。确认后将登记到账并扣减库存。", "确认实际到账", {
        inputValidator: (value) => Boolean(value?.trim()) && value.trim().length <= 100 || "请输入有效交易单号"
      });
      if (!isCurrent(orderId, request)) return;
      sent = true;
      await confirmFormalPayment({ orderId, paymentReviewVersion: version, actualAmountFen: yuanToFen(amount.value),
        bankReceivedDate: bankDate.value, bankVoucherRef: voucher.value.trim(), actualTransactionNo: reference.value });
    } else {
      await ElMessageBox.confirm("当前为测试环境，此操作仅模拟确认到账，不进行真实付款。确认时扣减库存，库存不足或商品不可用时订单仍待审核。", "模拟确认到账", { type: "warning", confirmButtonText: "确认模拟到账", cancelButtonText: "取消" });
      if (!isCurrent(orderId, request)) return;
      sent = true;
      await confirmPayment(orderId, version);
    }
    if (isCurrent(orderId, request)) {
      ElMessage.success(formal ? "已登记实际到账" : "已模拟确认到账");
      await load();
    }
  }
  catch (error) {
    if (error !== "cancel" && error !== "close" && isCurrent(orderId, request)) {
      if (error?.code === "PAYMENT_DECLARATION_CHANGED") { ElMessage.warning("付款申报已变化，请重新核对后操作。"); await load(); }
      else if (error?.code === "INSUFFICIENT_STOCK") { ElMessage.warning("本次未确认到账：库存不足或商品不可用，请核对库存及最新订单状态。"); await load(); }
      else if (sent && (!error?.functionName || error.code === "INTERNAL_ERROR")) {
        ElMessage.warning("确认到账结果尚未确定，正在刷新订单；请核对状态后再操作。");
        await load();
      } else ElMessage.error(friendlyError(error));
    }
  } finally { submitting.value = false; }
}
async function returnPaymentDeclaration() {
  if (submitting.value || loading.value || loadedOrderId !== route.params.id) return;
  if (!canReviewPayment(detail.value)) return ElMessage.warning("当前订单不可退回，请刷新并核对订单状态。");
  if (!detail.value?.paymentReviewVersion) return ElMessage.warning("付款审核凭证缺失或服务未配套更新，请联系管理员核对。");
  const orderId = loadedOrderId, request = loadRequest, version = detail.value?.paymentReviewVersion; submitting.value = true;
  const formal = detail.value.formalPaymentReview === true;
  let sent = false;
  try {
    const result = await ElMessageBox.prompt(formal ? "仅在未核实到账时退回。原付款期限不变。" : "说明未确认到账的原因，订单会退回待付款。",
      "退回付款申报", { inputPattern: /\S+/, inputErrorMessage: "请填写原因", confirmButtonText: "退回待付款" });
    if (!isCurrent(orderId, request)) return;
    sent = true;
    const rejectDeclaration = formal ? rejectFormalPaymentDeclaration : rejectPaymentDeclaration;
    await rejectDeclaration(orderId, result.value, version);
    if (isCurrent(orderId, request)) { ElMessage.success("付款申报已退回"); await load(); }
  }
  catch (error) {
    if (error !== "cancel" && error !== "close" && isCurrent(orderId, request)) {
      if (error?.code === "PAYMENT_DECLARATION_CHANGED") { ElMessage.warning("付款申报已变化，请重新核对后操作。"); await load(); }
      else if (sent && (!error?.functionName || error.code === "INTERNAL_ERROR")) { ElMessage.warning("退回结果尚未确定，正在刷新订单；请核对状态后再操作。"); await load(); }
      else ElMessage.error(friendlyError(error));
    }
  } finally { submitting.value = false; }
}
async function ship() {
  if (submitting.value || loading.value || loadedOrderId !== route.params.id) return;
  if (!shipping.company.trim() || !shipping.trackingNo.trim()) return ElMessage.warning("请填写物流公司和物流单号");
  const orderId = loadedOrderId, request = loadRequest; submitting.value = true;
  try { await shipOrder({ orderId, company: shipping.company.trim(), trackingNo: shipping.trackingNo.trim() }); if (isCurrent(orderId, request)) { ElMessage.success("发货成功"); Object.assign(shipping, { company: "", trackingNo: "" }); await load(); } }
  catch (error) {
    if (isCurrent(orderId, request)) {
      if (!error?.functionName || error.code === "INTERNAL_ERROR") { ElMessage.warning("发货结果尚未确定，正在刷新订单；请核对物流信息后再操作。"); await load(); }
      else ElMessage.error(friendlyError(error));
    }
  } finally { submitting.value = false; }
}
async function processReceipt() {
  if (submitting.value || loading.value || loadedOrderId !== route.params.id) return;
  const orderId = loadedOrderId, request = loadRequest; submitting.value = true;
  v3ReceiptResult.value = null;
  const formal = detail.value?.formalOrder === true;
  let sent = false;
  try {
    await ElMessageBox.confirm(formal ? "未主动确认的正式订单发货满七天后可确认收货；已收货订单可重试业绩待办。" : "发货满七天的 V3 订单可处理收货；已收货订单可重试经济待办。测试奖励不会进入正式可提现余额。", "处理 V3 收货", { type: "warning", confirmButtonText: "确认处理", cancelButtonText: "取消" });
    if (!isCurrent(orderId, request)) return;
    sent = true;
    const result = await processV3DueReceipt(orderId);
    if (!isCurrent(orderId, request)) return;
    v3ReceiptResult.value = result;
    if (result.receipt && result.receipt.reason === "NOT_DUE") ElMessage.info("尚未达到七天收货期限");
    else if (formal && result.economicProcessingComplete === true) ElMessage.success("正式收货及业绩待办已记录");
    else if (result.economicProcessingComplete === true) ElMessage.success("收货来源及待办已处理，模拟奖励尚未正式结算");
    else ElMessage.warning("部分经济待办尚未完成，请查看处理结果");
    await load();
  } catch (error) {
    if (error !== "cancel" && error !== "close" && isCurrent(orderId, request)) {
      if (sent && (!error?.functionName || error.code === "INTERNAL_ERROR")) {
        ElMessage.warning("收货处理结果尚未确定，正在刷新订单；请核对状态及待办后再操作。");
        await load();
      } else ElMessage.error(friendlyError(error, "收货处理失败，请稍后重试"));
    }
  } finally { submitting.value = false; }
}
onMounted(load);
watch(() => route.params.id, (next, previous) => {
  if (next && next !== previous) { v3ReceiptResult.value = null; Object.assign(shipping, { company: "", trackingNo: "" }); load(); }
});
onBeforeUnmount(() => { active = false; loadRequest++; });
</script>

<template>
  <section class="page-shell" v-loading="loading">
    <PageHeader title="订单详情" :description="detail ? `订单号：${detail.order.orderNo || detail.order._id || '未记录'}` : '正在加载订单信息'"><template #actions><el-button @click="router.back()">返回订单列表</el-button></template></PageHeader>
    <template v-if="detail">
      <div v-if="detail.order.economicDomain === 'V3' && ['SHIPPED', 'RECEIVED'].includes(detail.order.status)" class="section-card">
        <el-alert title="V3 收货与经济待办" :description="detail?.formalOrder ? '会员可主动确认；未确认的订单发货满七天后可自动或由后台确认。' : '会员收到商品后可主动确认；未确认的订单发货满七天后可由 TEST 定时任务或后台处理。模拟奖励不等于正式结算或可提现余额。'" type="info" :closable="false" show-icon />
        <div v-if="detail.order.status === 'RECEIVED'" class="v3-tasks">
          <template v-if="Array.isArray(detail.receiptTasks)"><div v-for="task in detail.receiptTasks" :key="task.kind">{{ taskKindLabels[task.kind] || task.kind }}：{{ task.status === 'DONE' ? '已处理' : task.status === 'PENDING' ? '待处理' : '状态待核对' }}<template v-if="task.status === 'PENDING' && task.lastErrorCode">（{{ taskErrors[task.lastErrorCode] || '处理失败' }}：{{ task.lastErrorCode }}）</template></div></template>
          <div v-else>待办状态暂不可用，请刷新或联系管理员核对。</div>
        </div>
        <el-button type="primary" :loading="submitting" style="margin-top:16px" @click="processReceipt">处理收货及待办</el-button>
        <template v-if="isTestOrder(detail) && detail.order.status === 'RECEIVED'"><el-button style="margin-top:16px" @click="toggleDirectSources">{{ directOpen ? '收起模拟直属来源' : '查看模拟直属来源' }}</el-button><div v-if="directOpen" v-loading="directLoading"><p>仅展示此订单的 TEST 模拟直属奖励来源，不代表正式结算或可提现余额。</p><p v-if="directError">{{ directError }} <el-button link type="primary" @click="loadDirectSources">重试</el-button></p><el-table v-else-if="directRows.length" :data="directRows"><el-table-column prop="beneficiaryMemberId" label="受益会员标识" min-width="160" /><el-table-column label="模拟金额" width="120"><template #default="{ row }">{{ Number.isSafeInteger(row.amountFen) && row.amountFen >= 0 ? '¥' + fenToYuan(row.amountFen) : '金额待核对' }}</template></el-table-column><el-table-column prop="settlementDate" label="周结日期" width="120" /><el-table-column prop="status" label="来源状态" width="130" /></el-table><p v-else-if="!directLoading">暂无此订单的模拟直属来源，不能据此判断其他奖励。</p><el-pagination v-if="!directError && directTotal > 10" v-model:current-page="directPage" layout="prev, pager, next" :total="directTotal" :page-size="10" @current-change="loadDirectSources" /></div></template>
        <template v-if="isTestOrder(detail) && detail.order.status === 'RECEIVED'"><el-button style="margin-top:16px" @click="toggleTeamSources">{{ teamOpen ? '收起模拟团队来源' : '查看模拟团队来源' }}</el-button><div v-if="teamOpen" v-loading="teamLoading"><p>仅展示此订单的 TEST 模拟团队奖励来源，不代表正式结算或可提现余额。</p><p v-if="teamError">{{ teamError }} <el-button link type="primary" @click="loadTeamSources">重试</el-button></p><el-table v-else-if="teamRows.length" :data="teamRows"><el-table-column prop="beneficiaryMemberId" label="受益会员标识" min-width="160" /><el-table-column label="来源等级" width="100"><template #default="{ row }">{{ agentLevelText(row.level) }}</template></el-table-column><el-table-column label="模拟金额" width="120"><template #default="{ row }">{{ Number.isSafeInteger(row.amountFen) && row.amountFen >= 0 ? '¥' + fenToYuan(row.amountFen) : '金额待核对' }}</template></el-table-column><el-table-column prop="settlementDate" label="周结日期" width="120" /><el-table-column prop="status" label="来源状态" width="130" /></el-table><p v-else-if="!teamLoading">暂无此订单的模拟团队来源；请结合待办状态核对。</p><el-pagination v-if="!teamError && teamTotal > 10" v-model:current-page="teamPage" layout="prev, pager, next" :total="teamTotal" :page-size="10" @current-change="loadTeamSources" /></div></template>
        <el-alert v-if="v3ReceiptResult?.receipt?.reason === 'NOT_DUE'" title="订单尚未达到七天收货期限，未执行收货。" type="info" :closable="false" show-icon style="margin-top:16px" />
        <div v-if="v3ReceiptResult && v3ReceiptResult.processing" class="v3-tasks">
          <div v-for="[key, label] in v3Tasks.filter(([kind]) => v3ReceiptResult.processing[kind])" :key="key">{{ label }}：{{ taskResultText(v3ReceiptResult.processing[key]) }}</div>
        </div>
      </div>
      <div v-else-if="detail.order.economicDomain !== 'V3'" class="section-card"><el-alert title="历史订单" description="历史订单与奖励记录仅供查询，不修改或重新计算。" type="info" :closable="false" /></div>
      <div class="detail-grid">
        <div>
          <div v-if="detail.order.paymentDeclaration || canReviewPayment(detail)" class="section-card payment-card">
            <div class="section-title payment-heading">
              <h2>{{ canReviewPayment(detail) ? (detail.formalPaymentReview ? '付款核验' : '测试付款核验') : '付款申报' }}</h2>
              <OrderStatusTag v-if="canReviewPayment(detail)" :status="detail.order.status" />
            </div>
            <p v-if="canReviewPayment(detail)" class="payment-instructions">
              {{ detail.formalPaymentReview ? '请在收款渠道核对交易单号和实际到账金额。' : '核对下方模拟交易单号和金额后，可模拟确认到账。请勿真实转账。' }}
            </p>
            <dl class="payment-fields">
              <div v-if="canReviewPayment(detail)" class="payment-reference">
                <dt>{{ detail.formalPaymentReview ? '申报交易单号' : '模拟交易单号' }}</dt>
                <dd>{{ detail.order.paymentDeclaration?.thirdPartyTransactionNo || '未提供' }}</dd>
              </div>
              <div><dt>申报金额</dt><dd class="money">{{ detail.order.paymentDeclaration?.amountFen != null ? '¥' + fenToYuan(detail.order.paymentDeclaration.amountFen) : '未提供' }}</dd></div>
              <div><dt>订单应付金额</dt><dd class="money">¥{{ fenToYuan(detail.order.payAmountFen) }}</dd></div>
              <div><dt>付款人</dt><dd>{{ detail.order.paymentDeclaration?.payerName || '未提供' }}</dd></div>
              <div><dt>申报付款时间</dt><dd>{{ formatDate(detail.order.paymentDeclaration?.paymentTime) }}</dd></div>
              <div>
                <dt>付款凭证</dt>
                <dd><el-button v-if="detail.order.paymentDeclaration?.proofImage" link type="primary" :loading="proofLoading" @click="showPaymentProof">查看凭证</el-button><span v-else>未提交</span></dd>
              </div>
            </dl>
            <template v-if="canReviewPayment(detail)">
              <p v-if="!detail.paymentReviewVersion" class="payment-instructions">付款审核凭证缺失，暂无法处理。请刷新或联系管理员。</p>
              <div class="payment-actions">
                <el-button type="primary" :loading="submitting" :disabled="!detail.paymentReviewVersion" @click="confirmIncomingPayment">{{ detail.formalPaymentReview ? '确认实际到账' : '模拟确认到账' }}</el-button>
                <el-button :disabled="submitting || !detail.paymentReviewVersion" @click="returnPaymentDeclaration">退回待付款</el-button>
              </div>
            </template>
          </div>
          <div class="section-card"><el-button v-if="detail.canRegisterUnpaidAcceptance" :loading="submitting" @click="excludeUnpaidAcceptance">登记未付款验收单</el-button><el-alert v-if="detail.order.economicExclusion" title="未付款验收单 · 已从正式业绩、奖励及全国双池中排除" type="warning" :closable="false" /><div class="section-title"><h2>订单信息</h2><OrderStatusTag :status="detail.order.status" /></div><el-descriptions :column="2" border><el-descriptions-item label="订单编号">{{ detail.order.orderNo || detail.order._id || '未记录' }}</el-descriptions-item><el-descriptions-item label="创建时间">{{ formatDate(detail.order.createdAt) }}</el-descriptions-item><el-descriptions-item v-if="detail.order.paidAt" label="支付时间">{{ formatDate(detail.order.paidAt) }}</el-descriptions-item><el-descriptions-item v-if="detail.order.shippedAt" label="发货时间">{{ formatDate(detail.order.shippedAt) }}</el-descriptions-item><el-descriptions-item v-if="detail.order.receivedAt" label="完成时间">{{ formatDate(detail.order.receivedAt) }}</el-descriptions-item><el-descriptions-item v-if="detail.order.closedAt" label="关闭时间">{{ formatDate(detail.order.closedAt) }}</el-descriptions-item></el-descriptions></div>
          <div class="section-card"><div class="section-title"><h2>商品信息</h2><span>{{ detail.order.totalQuantity ?? '-' }} 件</span></div><el-table :data="Array.isArray(detail.order.items) ? detail.order.items : []" border><el-table-column prop="name" label="商品" min-width="180" /><el-table-column prop="quantity" label="数量" width="80" /><el-table-column label="单价" width="120"><template #default="{ row }">¥{{ fenToYuan(row.priceFen) }}</template></el-table-column><el-table-column label="小计" width="120"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.subtotalFen) }}</span></template></el-table-column></el-table></div>
        </div>
        <div>
          <div class="section-card"><div class="section-title"><h2>收货信息</h2></div><el-descriptions :column="1"><el-descriptions-item label="收货人">{{ detail.order.addressSnapshot?.receiverName || '未记录' }}</el-descriptions-item><el-descriptions-item label="手机号">{{ detail.order.addressSnapshot?.phone || '未记录' }}</el-descriptions-item><el-descriptions-item label="收货地址">{{ [detail.order.addressSnapshot?.province, detail.order.addressSnapshot?.city, detail.order.addressSnapshot?.district, detail.order.addressSnapshot?.detailAddress].filter(Boolean).join(' ') || '未记录' }}</el-descriptions-item></el-descriptions></div>
          <div class="section-card"><div class="section-title"><h2>金额信息</h2></div><div class="amount-list"><div><span>商品金额</span><b>¥{{ fenToYuan(detail.order.goodsAmountFen) }}</b></div><div><span>运费</span><span>{{ detail.order.freightFen ? `¥${fenToYuan(detail.order.freightFen)}` : '免运费' }}</span></div><div class="amount-total"><span>应付金额</span><b>¥{{ fenToYuan(detail.order.payAmountFen) }}</b></div></div></div>
          <div v-if="detail.order.shippingInfo" class="section-card"><div class="section-title"><h2>物流信息</h2></div><el-descriptions :column="1"><el-descriptions-item label="物流公司">{{ detail.order.shippingInfo.company }}</el-descriptions-item><el-descriptions-item label="物流单号">{{ detail.order.shippingInfo.trackingNo }}</el-descriptions-item></el-descriptions></div>
          <div v-if="detail.order.economicDomain === 'V3' && !detail.historyOnly" class="section-card">
            <div class="section-title"><h2>会员与推荐关系</h2></div>
            <el-descriptions :column="1">
              <el-descriptions-item label="购买会员"><router-link v-if="detail.order.buyerUserId" :to="'/users/' + encodeURIComponent(detail.order.buyerUserId)">查看会员</router-link><span v-else>未记录</span></el-descriptions-item>
              <el-descriptions-item v-if="detail.order.status === 'RECEIVED'" label="收货时推荐链">
                <template v-if="detail.referralAtReceipt?.ancestorUserIds.length">
                  <span v-for="(userId, index) in detail.referralAtReceipt.ancestorUserIds" :key="userId">
                    <router-link :to="'/users/' + encodeURIComponent(userId)">{{ index === 0 ? '直属推荐人' : `第 ${index + 1} 级上级` }}</router-link>{{ index + 1 < detail.referralAtReceipt.ancestorUserIds.length ? ' / ' : '' }}
                  </span>
                </template>
                <span v-else>{{ detail.referralAtReceipt ? '收货时无上级' : '收货快照待核对' }}</span>
              </el-descriptions-item>
              <el-descriptions-item v-if="detail.order.status === 'RECEIVED'" label="关联奖励"><router-link :to="{ path: '/reward-records', query: { orderId: detail.order._id } }">查看奖励来源</router-link></el-descriptions-item>
            </el-descriptions>
          </div>
          <OrderAfterSales v-if="detail.order.economicDomain === 'V3' && (detail.formalOrder || isTestOrder(detail))" :key="detail.order._id" :order-id="detail.order._id" :formal="detail.formalOrder === true" />
          <div v-if="detail.order.refundRequest || detail.order.refundReview || detail.order.refundedAt" class="section-card">
            <div class="section-title"><h2>退款记录</h2></div>
            <el-descriptions :column="1">
              <el-descriptions-item label="申请金额">{{ detail.order.refundRequest?.amountFen != null ? '¥' + fenToYuan(detail.order.refundRequest.amountFen) : '-' }}</el-descriptions-item>
              <el-descriptions-item label="申请原因">{{ detail.order.refundRequest?.reason || '-' }}</el-descriptions-item>
              <el-descriptions-item v-if="detail.order.refundRequest?.requestedAt" label="申请时间">{{ formatDate(detail.order.refundRequest.requestedAt) }}</el-descriptions-item>
              <el-descriptions-item label="审核状态">{{ detail.order.refundReview?.status || '-' }}</el-descriptions-item>
              <el-descriptions-item label="审核备注">{{ detail.order.refundReview?.remark || '-' }}</el-descriptions-item>
              <el-descriptions-item v-if="detail.order.refundedAt || detail.order.refundReview?.refundedAt" label="退款时间">{{ formatDate(detail.order.refundedAt || detail.order.refundReview.refundedAt) }}</el-descriptions-item>
            </el-descriptions>
          </div>
          <div v-if="detail.order.economicDomain === 'V3' && ['REFUND_REVIEW', 'REFUND_PENDING'].includes(detail.order.status)" class="section-card"><el-alert title="异常售后处理规则待确认，当前仅可查看记录。" type="warning" :closable="false" /></div>
          <div v-if="detail.order.economicDomain === 'V3' && detail.order.status === 'PAID'" class="section-card"><div class="section-title"><h2>发货操作</h2><span>填写后订单变为待收货</span></div><el-form label-position="top"><el-form-item label="物流公司 *"><el-input v-model="shipping.company" placeholder="请输入物流公司" /></el-form-item><el-form-item label="物流单号 *"><el-input v-model="shipping.trackingNo" placeholder="请输入物流单号" /></el-form-item><el-button type="primary" :loading="submitting" @click="ship">确认发货</el-button></el-form></div>
        </div>
      </div>
    </template>
    <div v-else-if="!loading && loadError" class="section-card">
      <el-alert title="订单详情加载失败，请重试核对当前状态。" type="warning" :closable="false" show-icon />
      <div v-if="v3ReceiptResult?.receipt?.reason === 'NOT_DUE'" class="v3-tasks">上次处理结果：订单尚未达到七天收货期限，未执行收货。</div>
      <div v-if="v3ReceiptResult?.processing" class="v3-tasks"><div v-for="[key, label] in v3Tasks.filter(([kind]) => v3ReceiptResult.processing[kind])" :key="key">{{ label }}：{{ taskResultText(v3ReceiptResult.processing[key]) }}</div></div>
      <el-button type="primary" style="margin-top:16px" @click="load">重新加载</el-button>
    </div>
    <el-empty v-else-if="!loading" description="订单不存在或无法访问" />
    <el-dialog :model-value="!!proofUrl" title="付款凭证" width="600px" @close="proofUrl = ''"><img v-if="proofUrl" :src="proofUrl" alt="付款凭证" style="max-width:100%; display:block; margin:auto" /></el-dialog>
  </section>
</template>

<style scoped>
.payment-heading { align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.payment-instructions { color: var(--ui-text-secondary); margin: 0 0 16px; line-height: 1.5; }
.payment-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr)); gap: 16px 20px; margin: 0; padding: 16px; background: var(--ui-surface-muted); border-radius: var(--ui-radius); }
.payment-fields > div { min-width: 0; }
.payment-reference { grid-column: 1 / -1; }
.payment-fields dt { color: var(--ui-text-secondary); font-size: 13px; margin-bottom: 6px; }
.payment-fields dd { margin: 0; overflow-wrap: anywhere; line-height: 1.5; }
.payment-fields + .payment-instructions { margin: 12px 0 0; }
.payment-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
.payment-actions .el-button + .el-button { margin-left: 0; }
.amount-list { display: grid; gap: 14px; }
.amount-list > div { align-items: center; color: var(--ui-text-secondary); display: flex; justify-content: space-between; }
.amount-total { border-top: 1px solid var(--ui-border); color: var(--ui-text) !important; font-size: 16px; margin-top: 4px; padding-top: 16px; }
.amount-total b { color: var(--ui-brand-dark); font-size: 20px; }
.v3-tasks { display: grid; gap: 6px; margin-top: 16px; color: var(--ui-text-secondary); }
</style>
