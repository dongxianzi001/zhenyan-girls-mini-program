<script setup>
import { onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { adjustWallet, exportWalletRecords, getWalletDetail, getWallets } from "../services/reward";
import { downloadCsv } from "../utils/csv";
import { fenToYuan, yuanToFen } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const loading = ref(false);
const detailLoading = ref(false);
const adjusting = ref(false);
const rows = ref([]);
const total = ref(0);
const detail = ref(null);
const drawerOpen = ref(false);
const adjustOpen = ref(false);
const pagination = reactive({ page: 1, pageSize: 20 });
const adjustment = reactive({ userId: "", userName: "", direction: "IN", amountYuan: "", description: "" });

function userName(user) { return user && user.nickname || "用户资料已不可用"; }
function recordTypeText(value) { return ({ REWARD_SETTLE: "奖励结算入账", WITHDRAW_FREEZE: "结算额度冻结", WITHDRAW_RELEASE: "结算额度释放", WITHDRAW_COMPLETE: "结算打款完成", ADMIN_ADJUST: "管理员调整" })[value] || "未知流水"; }
function directionText(value) { return value === "IN" ? "收入" : "支出"; }
function directionType(value) { return value === "IN" ? "success" : "warning"; }
function createRequestId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") return globalThis.crypto.randomUUID().replace(/-/g, "");
  return `${Date.now()}${Math.random().toString(36).slice(2, 10)}`;
}

async function load() {
  loading.value = true;
  try {
    const result = await getWallets(pagination);
    rows.value = result.list || [];
    total.value = result.total || 0;
  } catch (error) { ElMessage.error(friendlyError(error, "结算额度账本加载失败，请稍后重试")); }
  finally { loading.value = false; }
}
async function openDetail(row) {
  drawerOpen.value = true;
  detail.value = null;
  detailLoading.value = true;
  try { detail.value = await getWalletDetail(row._id, { page: 1, pageSize: 50 }); }
  catch (error) { ElMessage.error(friendlyError(error, "结算额度详情加载失败，请稍后重试")); drawerOpen.value = false; }
  finally { detailLoading.value = false; }
}
function openAdjust() {
  if (!detail.value) return;
  Object.assign(adjustment, { userId: detail.value.wallet.userId, userName: userName(detail.value.user), direction: "IN", amountYuan: "", description: "" });
  adjustOpen.value = true;
}
async function submitAdjustment() {
  const amountFen = yuanToFen(adjustment.amountYuan);
  if (!amountFen || amountFen <= 0) return ElMessage.warning("请输入正确的调整金额");
  if (!adjustment.description.trim()) return ElMessage.warning("请填写调整说明");
  try {
    await ElMessageBox.confirm(`${adjustment.direction === "IN" ? "增加" : "扣减"} ¥${fenToYuan(amountFen)}，该操作会写入不可修改的结算额度流水。确认继续吗？`, "确认额度调整", { type: "warning", confirmButtonText: "确认调整", cancelButtonText: "取消" });
    adjusting.value = true;
    await adjustWallet({ userId: adjustment.userId, direction: adjustment.direction, amountFen, description: adjustment.description.trim(), requestId: createRequestId() });
    ElMessage.success("额度调整已完成");
    adjustOpen.value = false;
    await load();
    detail.value = await getWalletDetail(detail.value.wallet._id, { page: 1, pageSize: 50 });
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "额度调整失败，请稍后重试"));
  } finally { adjusting.value = false; }
}
async function exportCsv() {
  try {
    const result = await exportWalletRecords();
    downloadCsv("结算额度流水.csv", [
      { label: "用户", value: (row) => userName(row.user) }, { label: "流水类型", value: (row) => recordTypeText(row.recordType) }, { label: "方向", value: (row) => directionText(row.direction) }, { label: "金额(元)", value: (row) => fenToYuan(row.amountFen) }, { label: "关联来源", value: (row) => row.sourceType }, { label: "来源ID", value: (row) => row.sourceId }, { label: "时间", value: (row) => formatDate(row.createdAt) }
    ], result.list || []);
    if (result.limited) ElMessage.warning("导出结果达到5000条上限"); else ElMessage.success("结算额度流水已导出");
  } catch (error) { ElMessage.error(friendlyError(error, "结算额度流水导出失败，请稍后重试")); }
}

onMounted(load);
</script>

<template>
  <section class="page-shell">
    <PageHeader title="结算额度账本" description="查看已结算奖励的可申请结算额度和冻结额度。额度仅能通过奖励结算或带审计的管理员调整变更。" />
    <div class="toolbar-card"><div class="toolbar toolbar--right"><el-button @click="exportCsv">导出结算额度流水CSV</el-button></div></div>
    <div class="section-card" v-loading="loading">
      <el-table v-if="rows.length" :data="rows" row-key="_id" border @row-click="openDetail">
        <el-table-column label="用户" min-width="170"><template #default="{ row }"><strong>{{ userName(row.user) }}</strong><div v-if="row.user && row.user.maskedPhone" class="muted">{{ row.user.maskedPhone }}</div></template></el-table-column>
        <el-table-column label="可申请结算" width="150"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.availableBalanceFen) }}</span></template></el-table-column>
        <el-table-column label="冻结额度" width="140"><template #default="{ row }">¥{{ fenToYuan(row.frozenBalanceFen) }}</template></el-table-column>
        <el-table-column label="更新时间" width="170"><template #default="{ row }">{{ formatDate(row.updatedAt) }}</template></el-table-column>
        <el-table-column label="操作" width="100" fixed="right"><template #default="{ row }"><el-button link type="primary" @click.stop="openDetail(row)">查看流水</el-button></template></el-table-column>
      </el-table>
      <EmptyState v-else title="暂无结算额度记录" description="奖励完成结算入账或管理员进行合规调整后，会在这里生成技术账本记录。" />
      <div class="pagination"><el-pagination v-model:current-page="pagination.page" v-model:page-size="pagination.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[20, 50, 100]" :total="total" @current-change="load" @size-change="() => { pagination.page = 1; load(); }" /></div>
    </div>

    <el-drawer v-model="drawerOpen" title="结算额度流水" size="640px" destroy-on-close>
      <div v-loading="detailLoading" class="wallet-detail">
        <template v-if="detail">
          <div class="wallet-summary"><div><span>可申请结算</span><strong>¥{{ fenToYuan(detail.wallet.availableBalanceFen) }}</strong></div><div><span>冻结额度</span><b>¥{{ fenToYuan(detail.wallet.frozenBalanceFen) }}</b></div><el-button type="primary" plain @click="openAdjust">额度调整</el-button></div>
          <el-descriptions :column="1" border class="wallet-owner"><el-descriptions-item label="用户">{{ userName(detail.user) }}</el-descriptions-item><el-descriptions-item label="技术账本ID">{{ detail.wallet._id }}</el-descriptions-item></el-descriptions>
          <section class="records-section"><h3>结算额度流水</h3>
            <el-table v-if="detail.records.length" :data="detail.records" border><el-table-column label="类型" min-width="125"><template #default="{ row }">{{ recordTypeText(row.recordType) }}</template></el-table-column><el-table-column label="方向" width="80"><template #default="{ row }"><el-tag :type="directionType(row.direction)">{{ directionText(row.direction) }}</el-tag></template></el-table-column><el-table-column label="金额" width="110"><template #default="{ row }"><span :class="row.direction === 'IN' ? 'income' : 'expense'">{{ row.direction === 'IN' ? '+' : '-' }}¥{{ fenToYuan(row.amountFen) }}</span></template></el-table-column><el-table-column label="变更后可申请额度" width="130"><template #default="{ row }">¥{{ fenToYuan(row.afterAvailableFen) }}</template></el-table-column><el-table-column prop="description" label="说明" min-width="180" show-overflow-tooltip /></el-table>
            <EmptyState v-else title="暂无结算额度流水" description="该技术账本尚未产生可追溯的额度变更记录。" />
          </section>
        </template>
      </div>
    </el-drawer>

    <el-dialog v-model="adjustOpen" title="管理员额度调整" width="460px" destroy-on-close>
      <el-alert title="调整通过事务写入技术账本。系统会同步创建不可修改的结算额度流水和管理员审计记录。" type="warning" :closable="false" show-icon />
      <el-form class="adjust-form" label-position="top"><el-form-item label="调整用户"><el-input :model-value="adjustment.userName" disabled /></el-form-item><el-form-item label="调整方向"><el-radio-group v-model="adjustment.direction"><el-radio-button value="IN">增加额度</el-radio-button><el-radio-button value="OUT">扣减额度</el-radio-button></el-radio-group></el-form-item><el-form-item label="调整金额（元）"><el-input v-model="adjustment.amountYuan" inputmode="decimal" placeholder="例如 100.00" /></el-form-item><el-form-item label="调整说明"><el-input v-model="adjustment.description" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="请说明本次调整原因" /></el-form-item></el-form>
      <template #footer><el-button @click="adjustOpen = false">取消</el-button><el-button type="primary" :loading="adjusting" @click="submitAdjustment">确认调整</el-button></template>
    </el-dialog>
  </section>
</template>

<style scoped>
.wallet-detail{padding:0 4px}.wallet-summary{display:flex;align-items:center;gap:20px;margin-bottom:20px;padding:18px;border-radius:8px;background:var(--ui-surface-muted)}.wallet-summary>div{display:flex;flex-direction:column;gap:6px}.wallet-summary span{color:var(--ui-text-secondary);font-size:13px}.wallet-summary strong{color:var(--ui-brand-dark);font-size:26px}.wallet-summary b{font-size:18px}.wallet-summary .el-button{margin-left:auto}.wallet-owner{margin-bottom:22px}.records-section h3{margin:0 0 12px;font-size:16px}.income{color:var(--el-color-success)}.expense{color:var(--el-color-warning)}.adjust-form{margin-top:18px}@media (max-width:640px){.wallet-summary{align-items:flex-start;flex-wrap:wrap}.wallet-summary .el-button{margin-left:0;width:100%}}
</style>
