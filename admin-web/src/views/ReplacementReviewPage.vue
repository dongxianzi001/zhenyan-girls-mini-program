<script setup>
import { onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { approveReplacementRecord, getReplacementRecordDetail, getReplacementRecords, rejectReplacementRecord } from "../services/reward";

const loading = ref(false);
const status = ref("PENDING");
const records = ref([]);
const total = ref(0);
const detail = ref(null);
const drawerOpen = ref(false);
const statusText = { PENDING: "待审核", APPROVED: "已批准", REJECTED: "已拒绝", CANCELLED: "已取消" };
const levelText = { MEMBER: "普通用户", DISTRICT: "区代", CITY: "市代", PROVINCE: "省代" };

async function load() {
  loading.value = true;
  try { const result = await getReplacementRecords({ status: status.value, page: 1, pageSize: 50 }); records.value = result.list || []; total.value = result.total || 0; } catch (error) { ElMessage.error(error.message || "顶替申请加载失败"); } finally { loading.value = false; }
}
async function openDetail(row) {
  try { detail.value = await getReplacementRecordDetail(row._id); drawerOpen.value = true; } catch (error) { ElMessage.error(error.message || "详情加载失败"); }
}
async function review(action) {
  if (!detail.value) return;
  try {
    const prompt = action === "approve" ? "审核说明（选填）" : "拒绝原因（必填）";
    const result = await ElMessageBox.prompt(prompt, action === "approve" ? "确认批准顶替" : "拒绝顶替申请", { inputPlaceholder: action === "approve" ? "可留空" : "请填写原因", inputValidator: (value) => action === "reject" && !String(value || "").trim() ? "请填写拒绝原因" : true, confirmButtonText: "确认", cancelButtonText: "取消" });
    if (action === "approve") await approveReplacementRecord(detail.value.record._id, result.value || ""); else await rejectReplacementRecord(detail.value.record._id, result.value);
    ElMessage.success(action === "approve" ? "顶替已批准" : "申请已拒绝"); drawerOpen.value = false; await load();
  } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(error.message || "审核操作失败"); }
}
onMounted(load);
</script>

<template>
  <section class="page"><div class="heading"><div><h1>人员顶替审核</h1><p>审批只调整成员资格关系，不转移历史订单、业绩、奖励或团队。</p></div><el-select v-model="status" @change="load"><el-option label="待审核" value="PENDING"/><el-option label="已批准" value="APPROVED"/><el-option label="已拒绝" value="REJECTED"/><el-option label="已取消" value="CANCELLED"/></el-select></div>
    <el-card shadow="never"><el-table v-loading="loading" :data="records" @row-click="openDetail"><el-table-column label="原成员" min-width="160"><template #default="{row}">{{ row.originalUser?.nickname || row.originalUserId }}</template></el-table-column><el-table-column label="新成员" min-width="160"><template #default="{row}">{{ row.replacementUser?.nickname || row.replacementUserId }}</template></el-table-column><el-table-column label="直属上级" min-width="150"><template #default="{row}">{{ row.referrerUser?.nickname || row.referrerUserId }}</template></el-table-column><el-table-column prop="reason" label="原因" min-width="160"/><el-table-column label="状态" width="100"><template #default="{row}"><el-tag :type="row.status === 'PENDING' ? 'warning' : row.status === 'APPROVED' ? 'success' : 'info'">{{ statusText[row.status] || row.status }}</el-tag></template></el-table-column><el-table-column prop="createdAt" label="申请时间" min-width="180"/></el-table><el-empty v-if="!loading && !records.length" description="暂无人员顶替申请"/></el-card>
    <el-drawer v-model="drawerOpen" title="顶替申请详情" size="560px"><template v-if="detail"><el-alert :title="detail.warning || '审批后只建立新的直属关系，财务变化为 ¥0。'" type="warning" :closable="false" show-icon/><div class="people"><div><h3>原成员</h3><p>{{ detail.originalUser.nickname }} · {{ levelText[detail.originalUser.identityLevel] }}</p><p>直属上级：{{ detail.referrerUser?.nickname || '-' }}</p><p>历史有效订单：{{ detail.originalUser.metrics?.receivedOrderCount || 0 }}</p><p>直属成员：{{ detail.originalUser.metrics?.directMemberCount || 0 }}</p><p>参与状态：{{ detail.originalUser.participantStatus }}</p></div><div><h3>新成员</h3><p>{{ detail.replacementUser.nickname }} · {{ levelText[detail.replacementUser.identityLevel] }}</p><p>当前上级：{{ detail.replacementUser.referrerUserId || '未绑定' }}</p><p>历史有效订单：{{ detail.replacementUser.metrics?.receivedOrderCount || 0 }}</p><p>参与状态：{{ detail.replacementUser.participantStatus }}</p></div></div><el-descriptions :column="1" border><el-descriptions-item label="审批结果预览">原成员 ACTIVE → INACTIVE；新成员成为直属成员并保持自身身份等级。</el-descriptions-item><el-descriptions-item label="财务与业绩变化">¥0；不创建订单、业绩、奖励、结算额度流水或直属奖励序号。</el-descriptions-item></el-descriptions><div v-if="detail.record.status === 'PENDING'" class="actions"><el-button type="danger" plain @click="review('reject')">拒绝</el-button><el-button type="primary" @click="review('approve')">确认批准</el-button></div></template></el-drawer>
  </section>
</template>

<style scoped>
.page{max-width:1440px}.heading{align-items:flex-start;display:flex;justify-content:space-between;margin-bottom:20px}.heading h1{font-size:24px;margin:0 0 8px}.heading p{color:#718078;margin:0}.people{display:grid;gap:14px;grid-template-columns:1fr 1fr;margin:18px 0}.people>div{background:#f6faf7;border-radius:8px;padding:16px}.people h3{margin:0 0 12px}.people p{color:#506058;font-size:13px;margin:7px 0}.actions{display:flex;gap:12px;justify-content:flex-end;margin-top:24px}
</style>
