<script setup>
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { approveWithdraw, exportWithdrawRequests, getWithdrawRequestDetail, getWithdrawRequests, markWithdrawPaid, rejectWithdraw, startWithdrawReview } from "../services/reward";
import { downloadCsv } from "../utils/csv";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const loading = ref(false);
const detailLoading = ref(false);
const actionLoading = ref(false);
const rows = ref([]);
const total = ref(0);
const detail = ref(null);
const drawerOpen = ref(false);
const paidDialogOpen = ref(false);
const paidTarget = ref(null);
const filters = reactive({ status: "", page: 1, pageSize: 20 });
const paidForm = reactive({ externalPaidAt: "", paymentMethod: "银行卡", externalPaymentReference: "", auditRemark: "" });

const statuses = [
  { value: "", label: "全部状态" },
  { value: "PENDING", label: "待审核" },
  { value: "UNDER_REVIEW", label: "待审核" },
  { value: "APPROVED", label: "待打款" },
  { value: "REJECTED", label: "已驳回" },
  { value: "PAID", label: "已完成" },
  { value: "CANCELLED", label: "已取消" }
];
const request = computed(() => detail.value && detail.value.request);
function statusText(value) { return (statuses.find((item) => item.value === value) || {}).label || "未知状态"; }
function statusType(value) { return ({ PENDING: "warning", UNDER_REVIEW: "primary", APPROVED: "success", REJECTED: "danger", PAID: "success", CANCELLED: "info" })[value] || "info"; }
function userName(user) { return user && user.nickname || "用户资料已不可用"; }
function recordTypeText(value) { return ({ WITHDRAW_FREEZE: "结算额度冻结", WITHDRAW_RELEASE: "冻结额度释放", WITHDRAW_COMPLETE: "结算完成" })[value] || value || "-"; }
function accountOf(row) { return row && row.accountInfoSnapshot || {}; }
function payeeName(row) { const account = accountOf(row); return account.payeeName || account.realName || "历史记录未登记"; }
function bankName(row) { const account = accountOf(row); return account.bankName || (account.method === "银行卡" ? "历史记录未登记" : account.method || "历史记录未登记"); }
function bankCard(row) { const account = accountOf(row); return account.bankCardNo || account.account || "历史记录未登记"; }
function bankCardTail(row) { const digits = String(bankCard(row)).replace(/\D/g, ""); return digits ? `尾号 ${digits.slice(-4)}` : "未登记"; }

async function load() {
  loading.value = true;
  try { const result = await getWithdrawRequests(filters); rows.value = result.list || []; total.value = result.total || 0; }
  catch (error) { ElMessage.error(friendlyError(error, "结算申请加载失败，请稍后重试")); }
  finally { loading.value = false; }
}
function search() { filters.page = 1; load(); }
async function exportCsv() {
  try {
    const result = await exportWithdrawRequests({ status: filters.status });
    downloadCsv("结算申请记录.csv", [
      { label: "用户", value: (row) => userName(row.user) }, { label: "金额(元)", value: (row) => fenToYuan(row.amountFen) }, { label: "状态", value: (row) => statusText(row.status) }, { label: "申请时间", value: (row) => formatDate(row.createdAt) }, { label: "审核说明", value: (row) => row.auditRemark || "" }
    ], result.list || []);
    if (result.limited) ElMessage.warning("导出结果达到5000条上限"); else ElMessage.success("结算申请记录已导出");
  } catch (error) { ElMessage.error(friendlyError(error, "结算记录导出失败，请稍后重试")); }
}
async function openDetail(row) {
  drawerOpen.value = true;
  detail.value = null;
  detailLoading.value = true;
  try { detail.value = await getWithdrawRequestDetail(row._id); }
  catch (error) { ElMessage.error(friendlyError(error, "结算详情加载失败，请稍后重试")); drawerOpen.value = false; }
  finally { detailLoading.value = false; }
}
async function refreshAfterAction(id) {
  await load();
  if (detail.value && detail.value.request._id === id) detail.value = await getWithdrawRequestDetail(id);
}
async function startReview(row) {
  try {
    await ElMessageBox.confirm("确认将该申请标记为审核中吗？", "开始审核", { type: "warning", confirmButtonText: "确认", cancelButtonText: "取消" });
    actionLoading.value = true;
    const result = await startWithdrawReview(row._id);
    ElMessage.success(result.created ? "已进入审核中" : "当前申请状态无需重复操作");
    await refreshAfterAction(row._id);
  } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "操作失败，请稍后重试")); }
  finally { actionLoading.value = false; }
}
async function approve(row) {
  try {
    const { value } = await ElMessageBox.prompt("可填写审核说明，确认后进入待打款状态。", "审核通过", { inputPlaceholder: "审核说明（可选）", confirmButtonText: "确认通过", cancelButtonText: "取消", inputValidator: (value) => String(value || "").length <= 200 || "审核说明不能超过200字" });
    actionLoading.value = true;
    const result = await approveWithdraw(row._id, value || "");
    ElMessage.success(result.created ? "已审核通过，等待线下打款" : "当前申请状态无需重复操作");
    await refreshAfterAction(row._id);
  } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "审核失败，请稍后重试")); }
  finally { actionLoading.value = false; }
}
async function reject(row) {
  try {
    const { value } = await ElMessageBox.prompt("驳回后会立即释放用户冻结额度。", "驳回结算申请", { inputPlaceholder: "请填写驳回原因", confirmButtonText: "确认驳回", cancelButtonText: "取消", inputValidator: (value) => String(value || "").trim() ? true : "请填写驳回原因" });
    actionLoading.value = true;
    const result = await rejectWithdraw(row._id, value);
    ElMessage.success(result.created ? "已驳回并释放冻结额度" : "当前申请状态无需重复操作");
    await refreshAfterAction(row._id);
  } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "驳回结算申请失败，请稍后重试")); }
  finally { actionLoading.value = false; }
}
async function markPaid(row) {
  paidTarget.value = row;
  Object.assign(paidForm, { externalPaidAt: new Date().toISOString(), paymentMethod: "银行卡", externalPaymentReference: "", auditRemark: "" });
  paidDialogOpen.value = true;
}
async function confirmPaid() {
  if (!paidTarget.value || !paidForm.externalPaidAt || !String(paidForm.paymentMethod).trim()) return ElMessage.warning("请填写打款时间和打款方式");
  if (paidForm.externalPaymentReference.length > 100 || paidForm.auditRemark.length > 200) return ElMessage.warning("打款信息长度超出限制");
  try {
    actionLoading.value = true;
    const result = await markWithdrawPaid({ withdrawId: paidTarget.value._id, ...paidForm });
    ElMessage.success(result.created ? "已确认打款" : "当前申请状态无需重复操作");
    paidDialogOpen.value = false;
    await refreshAfterAction(paidTarget.value._id);
  } catch (error) { ElMessage.error(friendlyError(error, "确认打款失败，请稍后重试")); }
  finally { actionLoading.value = false; }
}

onMounted(load);
</script>

<template>
  <section class="page-shell">
    <PageHeader title="结算申请" description="审核用户奖励结算申请。平台通过外部银行渠道人工打款，系统仅记录审核与打款结果。" />
    <div class="toolbar-card"><div class="toolbar"><el-select v-model="filters.status" placeholder="全部状态" style="width:150px"><el-option v-for="item in statuses" :key="item.value || 'all'" :label="item.label" :value="item.value" /></el-select><div class="toolbar__actions"><el-button type="primary" @click="search">查询</el-button><el-button @click="Object.assign(filters, { status: '', page: 1 }); load()">重置</el-button><el-button @click="exportCsv">导出CSV</el-button></div></div></div>
    <div class="section-card" v-loading="loading">
      <el-table v-if="rows.length" :data="rows" row-key="_id" border @row-click="openDetail">
        <el-table-column label="用户" min-width="150"><template #default="{ row }"><strong>{{ userName(row.user) }}</strong><div v-if="row.user && row.user.maskedPhone" class="muted">{{ row.user.maskedPhone }}</div></template></el-table-column>
        <el-table-column label="申请金额" width="140"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.amountFen) }}</span></template></el-table-column>
        <el-table-column label="收款人" min-width="120"><template #default="{ row }">{{ payeeName(row) }}</template></el-table-column>
        <el-table-column label="开户银行" min-width="150"><template #default="{ row }">{{ bankName(row) }} · {{ bankCardTail(row) }}</template></el-table-column>
        <el-table-column label="状态" width="105"><template #default="{ row }"><el-tag :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column>
        <el-table-column label="申请时间" width="170"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
        <el-table-column label="操作" width="230" fixed="right"><template #default="{ row }"><el-button link type="primary" @click.stop="openDetail(row)">查看</el-button><el-button v-if="row.status === 'PENDING'" link type="warning" :loading="actionLoading" @click.stop="startReview(row)">审核</el-button><el-button v-if="row.status === 'UNDER_REVIEW'" link type="success" :loading="actionLoading" @click.stop="approve(row)">通过</el-button><el-button v-if="['PENDING', 'UNDER_REVIEW'].includes(row.status)" link type="danger" :loading="actionLoading" @click.stop="reject(row)">驳回</el-button><el-button v-if="row.status === 'APPROVED'" link type="success" :loading="actionLoading" @click.stop="markPaid(row)">确认打款</el-button></template></el-table-column>
      </el-table>
      <EmptyState v-else :title="filters.status ? '暂无符合条件的结算申请' : '暂无结算申请'" description="用户提交结算申请后，会在这里进入人工审核流程。" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[20, 50, 100]" :total="total" @current-change="load" @size-change="() => { filters.page = 1; load(); }" /></div>
    </div>
    <el-drawer v-model="drawerOpen" title="结算申请详情" size="620px" destroy-on-close><div v-loading="detailLoading" class="withdraw-detail"><template v-if="request"><div class="withdraw-amount"><span>申请金额</span><strong>¥{{ fenToYuan(request.amountFen) }}</strong><el-tag :type="statusType(request.status)">{{ statusText(request.status) }}</el-tag></div><el-descriptions :column="1" border><el-descriptions-item label="申请用户">{{ userName(detail.user) }}</el-descriptions-item><el-descriptions-item label="申请时间">{{ formatDate(request.createdAt) }}</el-descriptions-item><el-descriptions-item label="收款人">{{ payeeName(request) }}</el-descriptions-item><el-descriptions-item label="开户银行">{{ bankName(request) }}</el-descriptions-item><el-descriptions-item label="银行卡号">{{ bankCard(request) }}</el-descriptions-item><el-descriptions-item label="联系电话">{{ accountOf(request).phone || '历史记录未登记' }}</el-descriptions-item><el-descriptions-item label="开户支行">{{ accountOf(request).bankBranch || '未登记' }}</el-descriptions-item><el-descriptions-item label="申请备注">{{ request.applicationRemark || '-' }}</el-descriptions-item><el-descriptions-item label="审核说明">{{ request.auditRemark || '-' }}</el-descriptions-item><el-descriptions-item v-if="request.externalPaidAt" label="实际打款时间">{{ formatDate(request.externalPaidAt) }}</el-descriptions-item><el-descriptions-item v-if="request.externalPaymentMethod" label="打款方式">{{ request.externalPaymentMethod }}</el-descriptions-item><el-descriptions-item v-if="request.externalPaymentReference" label="银行流水号">{{ request.externalPaymentReference }}</el-descriptions-item></el-descriptions><section class="detail-section"><h3>关联技术账本流水</h3><el-table v-if="detail.walletRecords.length" :data="detail.walletRecords" border><el-table-column label="类型" min-width="130"><template #default="{ row }">{{ recordTypeText(row.recordType) }}</template></el-table-column><el-table-column label="金额" width="110"><template #default="{ row }">¥{{ fenToYuan(row.amountFen) }}</template></el-table-column><el-table-column label="时间" width="165"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column></el-table><EmptyState v-else title="暂无关联流水" /></section><div class="drawer-actions"><el-button v-if="request.status === 'PENDING'" type="warning" :loading="actionLoading" @click="startReview(request)">开始审核</el-button><el-button v-if="request.status === 'UNDER_REVIEW'" type="primary" :loading="actionLoading" @click="approve(request)">审核通过</el-button><el-button v-if="['PENDING', 'UNDER_REVIEW'].includes(request.status)" type="danger" plain :loading="actionLoading" @click="reject(request)">驳回申请</el-button><el-button v-if="request.status === 'APPROVED'" type="success" :loading="actionLoading" @click="markPaid(request)">确认已打款</el-button></div></template></div></el-drawer>
    <el-dialog v-model="paidDialogOpen" title="确认已通过外部渠道打款" width="520px" destroy-on-close><el-alert :closable="false" type="warning" show-icon :title="`请确认已通过外部渠道向该用户实际转账 ¥${fenToYuan(paidTarget && paidTarget.amountFen)}。`" /><el-form label-position="top" class="paid-form"><el-form-item label="打款时间（必填）"><el-date-picker v-model="paidForm.externalPaidAt" type="datetime" value-format="YYYY-MM-DDTHH:mm:ssZ" style="width:100%" /></el-form-item><el-form-item label="打款方式（必填）"><el-input v-model="paidForm.paymentMethod" maxlength="30" /></el-form-item><el-form-item label="银行流水号（选填）"><el-input v-model="paidForm.externalPaymentReference" maxlength="100" /></el-form-item><el-form-item label="打款备注（选填）"><el-input v-model="paidForm.auditRemark" type="textarea" maxlength="200" show-word-limit /></el-form-item></el-form><template #footer><el-button @click="paidDialogOpen = false">取消</el-button><el-button type="primary" :loading="actionLoading" @click="confirmPaid">确认已打款</el-button></template></el-dialog>
  </section>
</template>

<style scoped>
.withdraw-detail{padding:0 4px}.withdraw-amount{display:flex;align-items:center;gap:12px;margin-bottom:20px;padding:18px;border-radius:8px;background:var(--ui-surface-muted)}.withdraw-amount span{color:var(--ui-text-secondary)}.withdraw-amount strong{margin-right:auto;color:var(--ui-brand-dark);font-size:26px}.detail-section{margin-top:22px}.detail-section h3{margin:0 0 12px;font-size:16px}.drawer-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}
</style>
