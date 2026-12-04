<script setup>
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { exportWithdrawRequests, getWithdrawPayoutProof, getWithdrawRequestDetail, getWithdrawRequests, startWithdrawReview, approveWithdraw,
  rejectWithdraw, startWithdrawPayment, markWithdrawPaid, markWithdrawPaymentFailed, returnUnpaidWithdrawal } from "../services/reward";
import { downloadCsv } from "../utils/csv";
import { fenToYuan, yuanToFen } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const props = defineProps({ financeOnly: Boolean });
const loading = ref(false);
const loadError = ref("");
const detailLoading = ref(false);
const rows = ref([]);
const total = ref(0);
const detail = ref(null);
const drawerOpen = ref(false);
const formalAvailable = ref(false);
const showHistory = ref(false);
const busy = ref(false);
const formalList = computed(() => formalAvailable.value && !showHistory.value);
const historyScope = computed(() => showHistory.value ? "HISTORY" : undefined);
const paymentForm = reactive({ externalPaidAt: null, paymentMethod: "银行卡", externalPaymentReference: "", evidenceRef: "", bankResultRef: "", auditRemark: "" });
const paidAmountYuan = ref("");
const proofFile = ref(null);
const proofPreview = ref("");
const proofLoading = ref(false);
const filters = reactive({ status: "", page: 1, pageSize: 20 });

const statuses = [
  { value: "", label: "全部状态" },
  { value: "PENDING", label: "待审核" },
  { value: "UNDER_REVIEW", label: "审核中" },
  { value: "APPROVED", label: "审核通过" },
  { value: "PAYING", label: "打款中" },
  { value: "PAYMENT_FAILED", label: "打款失败待核对" },
  { value: "RETURNED", label: "已核实未扣款，已解冻" },
  { value: "REJECTED", label: "已驳回" },
  { value: "PAID", label: "已打款" },
  { value: "CANCELLED", label: "已取消" }
];
const listStatuses = computed(() => statuses.filter((item) => formalList.value ? item.value !== "CANCELLED"
  : !["PAYING", "PAYMENT_FAILED", "RETURNED"].includes(item.value)));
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

let loadRevision = 0;
let detailRevision = 0;
async function load() {
  const revision = ++loadRevision;
  loading.value = true;
  loadError.value = "";
  try {
    const result = await getWithdrawRequests({ ...filters, scope: historyScope.value });
    if (revision !== loadRevision) return;
    if (props.financeOnly && result.formalMode !== true) throw new Error("正式提现服务不可用");
    if (!showHistory.value) formalAvailable.value = result.formalMode === true;
    rows.value = result.list || [];
    total.value = result.total || 0;
  } catch (error) {
    if (revision !== loadRevision) return;
    rows.value = [];
    total.value = 0;
    loadError.value = friendlyError(error, "结算申请加载失败，请稍后重试");
  } finally { if (revision === loadRevision) loading.value = false; }
}
function search() { filters.page = 1; load(); }
function toggleHistory() {
  if (busy.value || loading.value) return;
  detailRevision += 1;
  drawerOpen.value = false;
  detail.value = null;
  detailLoading.value = false;
  rows.value = [];
  total.value = 0;
  showHistory.value = !showHistory.value;
  Object.assign(filters, { status: "", page: 1 });
  return load();
}
async function exportCsv() {
  try {
    const result = await exportWithdrawRequests({ status: filters.status, scope: historyScope.value });
    downloadCsv("结算申请记录.csv", [
      { label: "用户", value: (row) => userName(row.user) }, { label: "金额(元)", value: (row) => fenToYuan(row.amountFen) }, { label: "状态", value: (row) => statusText(row.status) }, { label: "申请时间", value: (row) => formatDate(row.createdAt) }, { label: "审核说明", value: (row) => row.auditRemark || "" }
    ], result.list || []);
    if (result.limited) ElMessage.warning("导出结果达到5000条上限"); else ElMessage.success("结算申请记录已导出");
  } catch (error) { ElMessage.error(friendlyError(error, "结算记录导出失败，请稍后重试")); }
}
async function openDetail(row) {
  const revision = ++detailRevision;
  drawerOpen.value = true;
  detail.value = null;
  Object.assign(paymentForm, { externalPaidAt: null, paymentMethod: "银行卡", externalPaymentReference: "", evidenceRef: "", bankResultRef: "", auditRemark: "" });
  paidAmountYuan.value = "";
  proofFile.value = null;
  proofPreview.value = "";
  proofLoading.value = false;
  detailLoading.value = true;
  try {
    const result = await getWithdrawRequestDetail(row._id, historyScope.value);
    if (revision === detailRevision) detail.value = result;
  } catch (error) {
    if (revision !== detailRevision) return;
    ElMessage.error(friendlyError(error, "结算详情加载失败，请稍后重试"));
    drawerOpen.value = false;
  } finally { if (revision === detailRevision) detailLoading.value = false; }
}
function selectProof(event) {
  const file = event.target.files?.[0];
  proofFile.value = null;
  if (!file) return;
  if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 2 * 1024 * 1024) {
    event.target.value = "";
    return ElMessage.warning("请选择 2MB 以内的 JPG 或 PNG 回单");
  }
  proofFile.value = file;
}
async function showPayoutProof() {
  if (!request.value?.hasProofImage || proofLoading.value) return;
  const revision = detailRevision;
  proofLoading.value = true;
  try {
    const result = await getWithdrawPayoutProof(request.value._id);
    if (revision === detailRevision && drawerOpen.value && ["image/jpeg", "image/png"].includes(result.mimeType)) {
      proofPreview.value = `data:${result.mimeType};base64,${result.base64}`;
    }
  } catch (error) {
    if (revision === detailRevision) ElMessage.error(friendlyError(error, "打款回单暂不可读取"));
  } finally { if (revision === detailRevision) proofLoading.value = false; }
}
async function payoutProofPayload(file) {
  if (!file) return {};
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let pos = 0; pos < bytes.length; pos += 8192) binary += String.fromCharCode(...bytes.subarray(pos, pos + 8192));
  return { proofImageBase64: btoa(binary), proofMimeType: file.type };
}
async function handleAction(action) {
  if (busy.value || !drawerOpen.value || !formalList.value || !request.value || !detail.value.formalMode) return;
  const row = request.value;
  const id = row._id;
  const form = { ...paymentForm };
  const image = proofFile.value;
  const note = form.auditRemark.trim();
  if (action === "return" && (!note || !form.bankResultRef.trim())) return ElMessage.warning("请填写银行核查结论和凭据编号");
  if (["reject", "failed"].includes(action) && !note) return ElMessage.warning("请填写处理说明");
  const paidAt = form.externalPaidAt;
  const externalPaidAmountFen = yuanToFen(paidAmountYuan.value);
  if (action === "paid" && (!(paidAt instanceof Date) || !Number.isFinite(paidAt.getTime())
    || !form.externalPaymentReference.trim() || (!form.evidenceRef.trim() && !image))) {
    return ElMessage.warning("请填写实际打款时间、银行流水号，并上传回单或填写凭证编号");
  }
  if (action === "paid" && (!Number.isSafeInteger(externalPaidAmountFen) || externalPaidAmountFen !== row.amountFen)) {
    return ElMessage.warning("请按银行回单填写实付金额，并核对是否与申请金额一致");
  }
  const operations = {
    return: () => returnUnpaidWithdrawal(id, note, form.bankResultRef.trim()),
    review: () => startWithdrawReview(id),
    approve: () => approveWithdraw(id, note),
    reject: () => rejectWithdraw(id, note),
    startPayment: () => startWithdrawPayment(id),
    paid: async () => markWithdrawPaid({ withdrawId: id, ...form, externalPaidAmountFen, externalPaidAt: paidAt.toISOString(),
      ...await payoutProofPayload(image) }),
    failed: () => markWithdrawPaymentFailed(id, note)
  };
  busy.value = true;
  try {
    if (action === "return") await ElMessageBox.confirm("已向银行确认未扣款，且该笔转账不会继续执行？确认后将退回可提现余额。", "登记银行核查结果", { type: "warning" });
    if (action === "startPayment") {
      await ElMessageBox.confirm("先核对银行记录，确认这笔申请尚未打款。登记后由当前管理员处理。", "登记人工打款中", { type: "warning" });
    }
    if (action === "paid") {
      await ElMessageBox.confirm(`确认已通过外部渠道打款 ¥${fenToYuan(row.amountFen)}，且凭证与申请一致？`, "登记实际已付款", { type: "warning" });
    }
    const result = await operations[action]();
    ElMessage.success(result.changed ? "处理结果已记录" : "已处理，状态已刷新");
    if (drawerOpen.value && request.value?._id === id) await openDetail(row);
    await load();
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "提现处理失败，请稍后重试"));
  } finally { busy.value = false; }
}
onMounted(load);
</script>

<template>
  <section class="page-shell">
    <PageHeader :title="financeOnly || formalList ? '正式提现申请' : '历史结算申请'" :description="financeOnly || formalList ? '审核申请并登记外部打款结果。' : '历史申请供查询与导出。'" />
    <div class="toolbar-card"><div class="toolbar"><el-select v-model="filters.status" placeholder="全部状态" style="width:150px"><el-option v-for="item in listStatuses" :key="item.value || 'all'" :label="item.label" :value="item.value" /></el-select><div class="toolbar__actions"><el-button type="primary" @click="search">查询</el-button><el-button @click="Object.assign(filters, { status: '', page: 1 }); load()">重置</el-button><el-button v-if="!financeOnly && !formalList" @click="exportCsv">导出CSV</el-button><el-button v-if="!financeOnly && formalAvailable" :disabled="loading || busy" @click="toggleHistory">{{ showHistory ? '返回正式提现' : '查看历史结算' }}</el-button></div></div></div>
    <div class="section-card" v-loading="loading">
      <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" show-icon><el-button link @click="load">重试</el-button></el-alert>
      <el-table v-else-if="rows.length" :data="rows" row-key="_id" border @row-click="openDetail">
        <el-table-column label="用户" min-width="150"><template #default="{ row }"><strong>{{ userName(row.user) }}</strong><div v-if="row.user && row.user.maskedPhone" class="muted">{{ row.user.maskedPhone }}</div></template></el-table-column>
        <el-table-column label="申请金额" width="140"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.amountFen) }}</span></template></el-table-column>
        <el-table-column label="收款人" min-width="120"><template #default="{ row }">{{ payeeName(row) }}</template></el-table-column>
        <el-table-column label="开户银行" min-width="150"><template #default="{ row }">{{ bankName(row) }} · {{ bankCardTail(row) }}</template></el-table-column>
        <el-table-column label="状态" width="105"><template #default="{ row }"><el-tag :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column>
        <el-table-column v-if="formalList" label="处理截止（北京时间）" min-width="195"><template #default="{row}">{{ row.deadline ? formatDate(row.deadline) + ":59" : "待公布日历" }} · {{ row.deadlineStatus }}</template></el-table-column>
        <el-table-column label="申请时间" width="170"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
        <el-table-column label="操作" width="90" fixed="right"><template #default="{ row }"><el-button link type="primary" @click.stop="openDetail(row)">查看</el-button></template></el-table-column>
      </el-table>
      <EmptyState v-else :title="filters.status ? '暂无符合条件的结算申请' : '暂无结算申请'" :description="financeOnly || formalList ? '没有可查询的正式提现申请。' : '没有可查询的历史结算申请。'" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[20, 50, 100]" :total="total" @current-change="load" @size-change="() => { filters.page = 1; load(); }" /></div>
    </div>
    <el-drawer v-model="drawerOpen" title="结算申请详情" size="620px" destroy-on-close><div v-loading="detailLoading" class="withdraw-detail"><template v-if="request"><div class="withdraw-amount"><span>申请金额</span><strong>¥{{ fenToYuan(request.amountFen) }}</strong><el-tag :type="statusType(request.status)">{{ statusText(request.status) }}</el-tag></div><el-descriptions :column="1" border><el-descriptions-item label="申请用户">{{ userName(detail.user) }}</el-descriptions-item><el-descriptions-item label="申请时间">{{ formatDate(request.createdAt) }}</el-descriptions-item><el-descriptions-item label="收款人">{{ payeeName(request) }}</el-descriptions-item><el-descriptions-item label="开户银行">{{ bankName(request) }}</el-descriptions-item><el-descriptions-item label="银行卡号">{{ bankCard(request) }}</el-descriptions-item><el-descriptions-item label="联系电话">{{ accountOf(request).phone || '历史记录未登记' }}</el-descriptions-item><el-descriptions-item label="开户支行">{{ accountOf(request).bankBranch || '未登记' }}</el-descriptions-item><el-descriptions-item label="申请备注">{{ request.applicationRemark || '-' }}</el-descriptions-item><el-descriptions-item label="审核说明">{{ request.auditRemark || '-' }}</el-descriptions-item><el-descriptions-item v-if="request.externalPaidAt" label="实际打款时间">{{ formatDate(request.externalPaidAt) }}</el-descriptions-item><el-descriptions-item v-if="request.externalPaymentMethod" label="打款方式">{{ request.externalPaymentMethod }}</el-descriptions-item><el-descriptions-item v-if="request.externalPaymentReference" label="银行流水号">{{ request.externalPaymentReference }}</el-descriptions-item><el-descriptions-item v-if="request.evidenceRef" label="打款凭证编号">{{ request.evidenceRef }}</el-descriptions-item></el-descriptions><section class="detail-section"><h3>关联技术账本流水</h3><el-table v-if="detail.walletRecords.length" :data="detail.walletRecords" border><el-table-column label="类型" min-width="130"><template #default="{ row }">{{ recordTypeText(row.recordType) }}</template></el-table-column><el-table-column label="金额" width="110"><template #default="{ row }">¥{{ fenToYuan(row.amountFen) }}</template></el-table-column><el-table-column label="时间" width="165"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column></el-table><EmptyState v-else title="暂无关联流水" /></section>
      <template v-if="formalList && detail.formalMode">
        <section v-if="request.hasProofImage" class="detail-section">
          <el-button link type="primary" :loading="proofLoading" @click="showPayoutProof">查看打款回单</el-button>
          <img v-if="proofPreview" class="payout-proof" :src="proofPreview" alt="银行打款回单" />
        </section>
        <p v-if="request.externalPaidAmountFen" class="detail-section">登记实付金额 ¥{{ fenToYuan(request.externalPaidAmountFen) }}</p>
        <section v-if="detail.audit.length" class="detail-section">
          <h3>处理记录</h3>
          <el-table :data="detail.audit" border>
            <el-table-column label="状态" min-width="115"><template #default="{ row }">{{ statusText(row.toStatus) }}</template></el-table-column>
            <el-table-column prop="operator" label="操作人编号" width="108" />
            <el-table-column prop="remark" label="说明" min-width="120" />
            <el-table-column prop="bankResultRef" label="核查凭据" min-width="110" />
            <el-table-column label="时间" width="165"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
          </el-table>
        </section>
        <section v-if="['PENDING', 'UNDER_REVIEW', 'APPROVED', 'PAYMENT_FAILED'].includes(request.status) || detail.canRegisterPayment" class="detail-section">
          <el-form label-position="top" :disabled="busy">
            <el-form-item v-if="['PENDING', 'UNDER_REVIEW', 'PAYMENT_FAILED'].includes(request.status) || detail.canRegisterPayment" label="处理说明">
              <el-input v-model="paymentForm.auditRemark" type="textarea" maxlength="200" />
            </el-form-item>
            <template v-if="detail.canRegisterPayment">
              <el-form-item label="实际打款时间"><el-date-picker v-model="paymentForm.externalPaidAt" type="datetime" /></el-form-item>
              <el-form-item label="实际打款金额（元）"><el-input v-model.trim="paidAmountYuan" inputmode="decimal" placeholder="按银行回单填写" /></el-form-item>
              <el-form-item label="打款方式"><el-input v-model="paymentForm.paymentMethod" maxlength="30" /></el-form-item>
              <el-form-item label="银行流水号"><el-input v-model="paymentForm.externalPaymentReference" maxlength="100" /></el-form-item>
              <el-form-item label="上传银行回单"><input type="file" accept="image/jpeg,image/png" aria-label="上传银行回单" :disabled="busy" @change="selectProof" /></el-form-item>
              <el-form-item v-if="!proofFile" label="外部凭证编号"><el-input v-model="paymentForm.evidenceRef" maxlength="200" placeholder="已在银行系统归档时可填写凭证编号" /></el-form-item>
            </template>
            <el-form-item v-if="request.status === 'PAYMENT_FAILED'" label="未扣款银行核查凭据"><el-input v-model.trim="paymentForm.bankResultRef" maxlength="200" /></el-form-item>
          </el-form>
          <div class="drawer-actions">
            <el-button v-if="request.status === 'PENDING'" type="primary" :disabled="busy" @click="handleAction('review')">开始审核</el-button>
            <el-button v-if="request.status === 'UNDER_REVIEW'" type="primary" :disabled="busy" @click="handleAction('approve')">审核通过</el-button>
            <el-button v-if="['PENDING', 'UNDER_REVIEW'].includes(request.status)" type="danger" plain :disabled="busy" @click="handleAction('reject')">驳回并解冻</el-button>
            <el-button v-if="request.status === 'APPROVED'" type="primary" :disabled="busy" @click="handleAction('startPayment')">登记人工打款中</el-button>
            <el-button v-if="detail.canRegisterPayment" type="primary" :disabled="busy" @click="handleAction('paid')">登记已付款</el-button>
            <el-button v-if="detail.canRegisterPayment && request.status === 'PAYING'" type="danger" plain :disabled="busy" @click="handleAction('failed')">记录打款失败</el-button>
            <el-button v-if="request.status === 'PAYMENT_FAILED'" type="warning" :disabled="busy" @click="handleAction('return')">银行已确认未扣款，解冻</el-button>
          </div>
        </section>
      </template>
    </template></div></el-drawer>

  </section>
</template>

<style scoped>
.payout-proof { display: block; max-width: 100%; max-height: 420px; object-fit: contain; }
.withdraw-detail{padding:0 4px}.withdraw-amount{display:flex;align-items:center;gap:12px;margin-bottom:20px;padding:18px;border-radius:8px;background:var(--ui-surface-muted)}.withdraw-amount span{color:var(--ui-text-secondary)}.withdraw-amount strong{margin-right:auto;color:var(--ui-brand-dark);font-size:26px}.detail-section{margin-top:22px}.detail-section h3{margin:0 0 12px;font-size:16px}.drawer-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}
</style>
