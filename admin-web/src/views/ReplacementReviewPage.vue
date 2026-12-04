<script setup>
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { getReplacementRecordDetail, getReplacementRecords } from "../services/reward";

const loading = ref(false);
const status = ref("PENDING");
const records = ref([]);
const total = ref(0);
const currentPage = ref(1);
const loadError = ref("");
const detail = ref(null);
const drawerOpen = ref(false);
const statusText = { PENDING: "待审核", APPROVED: "已批准", REJECTED: "已拒绝", CANCELLED: "已取消" };
const levelText = { MEMBER: "普通用户", DISTRICT: "区代", CITY: "市代", PROVINCE: "省代" };

let listRequest = 0;
async function load(page = 1) {
  const request = ++listRequest;
  const requestedStatus = status.value;
  loading.value = true;
  currentPage.value = page;
  loadError.value = "";
  records.value = [];
  total.value = 0;
  try {
    const result = await getReplacementRecords({ status: requestedStatus, page, pageSize: 50 });
    if (request !== listRequest) return;
    records.value = result.list || [];
    total.value = result.total || 0;
    currentPage.value = page;
  } catch (error) { if (request === listRequest) { loadError.value = error.message || "顶替记录加载失败"; ElMessage.error(loadError.value); } }
  finally { if (request === listRequest) loading.value = false; }
}
async function openDetail(row) {
  try { detail.value = await getReplacementRecordDetail(row._id); drawerOpen.value = true; } catch (error) { ElMessage.error(error.message || "详情加载失败"); }
}
onMounted(() => load(1));
</script>

<template>
  <section class="page"><div class="heading"><div><h1>历史人员顶替记录</h1><p>人员顶替政策尚未确认，历史记录仅供查询。</p></div><el-select v-model="status" @change="load(1)"><el-option label="待审核" value="PENDING"/><el-option label="已批准" value="APPROVED"/><el-option label="已拒绝" value="REJECTED"/><el-option label="已取消" value="CANCELLED"/></el-select></div>
    <el-card shadow="never"><el-table v-loading="loading" :data="records" @row-click="openDetail"><el-table-column label="原成员" min-width="160"><template #default="{row}">{{ row.originalUser?.nickname || row.originalUserId }}</template></el-table-column><el-table-column label="新成员" min-width="160"><template #default="{row}">{{ row.replacementUser?.nickname || row.replacementUserId }}</template></el-table-column><el-table-column label="直属上级" min-width="150"><template #default="{row}">{{ row.referrerUser?.nickname || row.referrerUserId }}</template></el-table-column><el-table-column prop="reason" label="原因" min-width="160"/><el-table-column label="状态" width="100"><template #default="{row}"><el-tag :type="row.status === 'PENDING' ? 'warning' : row.status === 'APPROVED' ? 'success' : 'info'">{{ statusText[row.status] || row.status }}</el-tag></template></el-table-column><el-table-column prop="createdAt" label="申请时间" min-width="180"/></el-table><el-empty v-if="!loading && !loadError && !records.length" description="暂无人员顶替申请"/></el-card>
    <el-drawer v-model="drawerOpen" title="顶替申请详情" size="560px"><template v-if="detail"><el-alert title="人员顶替政策尚未确认，历史记录仅供查询。" type="warning" :closable="false" show-icon/><div class="people"><div><h3>原成员</h3><p>{{ detail.originalUser.nickname }} · {{ levelText[detail.originalUser.identityLevel] }}</p><p>直属上级：{{ detail.referrerUser?.nickname || '-' }}</p><p>历史有效订单：{{ detail.originalUser.metrics?.receivedOrderCount || 0 }}</p><p>直属成员：{{ detail.originalUser.metrics?.directMemberCount || 0 }}</p><p>参与状态：{{ detail.originalUser.participantStatus }}</p></div><div><h3>新成员</h3><p>{{ detail.replacementUser.nickname }} · {{ levelText[detail.replacementUser.identityLevel] }}</p><p>当前上级：{{ detail.replacementUser.referrerUserId || '未绑定' }}</p><p>历史有效订单：{{ detail.replacementUser.metrics?.receivedOrderCount || 0 }}</p><p>参与状态：{{ detail.replacementUser.participantStatus }}</p></div></div></template></el-drawer>
    <el-button v-if="loadError" @click="load(currentPage)">重新加载记录</el-button>
    <el-pagination v-if="total > 50" layout="total, prev, pager, next" :current-page="currentPage" :page-size="50" :total="total" @current-change="load" />
  </section>
</template>

<style scoped>
.page{max-width:1440px}.heading{align-items:flex-start;display:flex;justify-content:space-between;margin-bottom:20px}.heading h1{font-size:24px;margin:0 0 8px}.heading p{color:#718078;margin:0}.people{display:grid;gap:14px;grid-template-columns:1fr 1fr;margin:18px 0}.people>div{background:#f6faf7;border-radius:8px;padding:16px}.people h3{margin:0 0 12px}.people p{color:#506058;font-size:13px;margin:7px 0}.actions{display:flex;gap:12px;justify-content:flex-end;margin-top:24px}
</style>
