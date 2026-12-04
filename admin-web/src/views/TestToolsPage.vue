<script setup>
import { reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import { completeUpgradeTestScenario, createInactiveTraversalTestOrder, createSettlementTestReward, prepareReplacementTestScenario } from "../services/test-tools";
import { fenToYuan, yuanToFen } from "../utils/money";
import { processV3SimulatedDirect, listV3SimulatedDirectRewards, previewV3NationalSimulation, previewV3NationalSales, processV3SimulatedWeek, listV3SimulatedWeeklyPosted, previewV3SimulatedPeer, postV3SimulatedPeer, postV3NationalSimulation, getV3NationalSimulation } from "../services/reward";
import { processV3DueReceipt } from "../services/order";
import { processV3MonthlyPromotion } from "../services/agent";

const submitting = ref(false);
const v3EventId = ref("");
const v3Working = ref(false);
const v3Rewards = ref([]);
const v3Total = ref(0);
const v3OrderId = ref("");
const v3ReceiptWorking = ref(false);
const v3ReceiptResult = ref(null);
const nationalMonth = ref("");
const nationalWorking = ref(false);
const nationalResult = ref(null);
const nationalSalesResult = ref(null);
const monthlyWorking = ref(false);
const monthlyResult = ref(null);
const weeklyDate = ref("");
const weeklyWorking = ref(false);
const weeklyResult = ref(null);
const weeklyRows = ref([]);
const weeklyPage = ref(1);
const weeklyTotal = ref(0);
const weeklyLoading = ref(false);
const weeklyLoadedDate = ref("");
const peerResult = ref(null);
const peerLoading = ref(false);
let weeklyRequest = 0;
let nationalRequest = 0;
watch(weeklyDate, () => { weeklyRequest++; weeklyRows.value = []; weeklyTotal.value = 0; weeklyPage.value = 1; weeklyLoadedDate.value = ""; weeklyLoading.value = false; weeklyResult.value = null; peerResult.value = null; });
watch(nationalMonth, () => { nationalRequest++; nationalResult.value = null; nationalSalesResult.value = null; nationalWorking.value = false; });
async function previewPeer(row) {
  if (peerLoading.value) return;
  const request = weeklyRequest;
  peerLoading.value = true; peerResult.value = null;
  try {
    const result = await previewV3SimulatedPeer(row._id);
    if (request === weeklyRequest) peerResult.value = result;
  } catch (error) { if (request === weeklyRequest) ElMessage.error(errorMessage(error)); }
  finally { peerLoading.value = false; }
}
async function postPeer(row) {
  if (peerLoading.value) return;
  const request = weeklyRequest;
  peerLoading.value = true; peerResult.value = null;
  try {
    const result = await postV3SimulatedPeer(row._id);
    if (request !== weeklyRequest) return;
    peerResult.value = result.eligible ? Object.assign({ eligible: true, recorded: true }, result.reward) : result;
    ElMessage.success(result.eligible ? (result.created ? "模拟平级奖已记录，不可提现" : "该模拟平级奖已记录") : "该来源不符合平级奖条件");
  } catch (error) { if (request === weeklyRequest) ElMessage.error(errorMessage(error)); }
  finally { peerLoading.value = false; }
}
async function loadWeeklyRows(currentPage = 1) {
  const date = weeklyDate.value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ElMessage.warning("请选择周三结算日期");
  const request = ++weeklyRequest;
  weeklyLoading.value = true;
  weeklyRows.value = [];
  weeklyLoadedDate.value = "";
  peerResult.value = null;
  try {
    const data = await listV3SimulatedWeeklyPosted({ settlementDate: date, page: currentPage, pageSize: 20 });
    if (request !== weeklyRequest) return;
    weeklyRows.value = data.list || [];
    weeklyPage.value = data.page;
    weeklyTotal.value = data.total;
    weeklyLoadedDate.value = date;
  } catch (error) { if (request === weeklyRequest) ElMessage.error(errorMessage(error)); }
  finally { if (request === weeklyRequest) weeklyLoading.value = false; }
}
async function processWeekly() {
  if (weeklyWorking.value) return;
  const date = weeklyDate.value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ElMessage.warning("请选择周三结算日期");
  weeklyWorking.value = true;
  try {
    await ElMessageBox.confirm(`仅处理 ${date} 的 TEST 模拟来源，不进入正式账本或可提现余额；来源和控制不完整时会拒绝。`, "执行模拟周结", { type: "warning" });
    if (weeklyDate.value !== date) { ElMessage.warning("结算日期已变化，请重新确认"); return; }
    weeklyResult.value = null;
    weeklyRequest++; weeklyRows.value = []; weeklyTotal.value = 0; weeklyLoadedDate.value = ""; weeklyLoading.value = false;
    const result = await processV3SimulatedWeek(date);
    if (weeklyDate.value === date) weeklyResult.value = result;
    if (result.reason === "MORE_WORK") ElMessage.info(`${date} 本批已处理，可再次执行以继续`);
    else ElMessage.success(`${date} 模拟周结已处理，请核对结果`);
  } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(`${date}：${error?.message || "模拟周结结果未确认，请稍后核对"}${error?.code ? `（${error.code}）` : ""}`); }
  finally { weeklyWorking.value = false; }
}
async function processMonthly() {
  if (monthlyWorking.value) return;
  monthlyWorking.value = true;
  try {
    await ElMessageBox.confirm("仅处理服务端确定的下一到期月份，可能更新符合条件的 TEST 会员等级；控制和数据未就绪时会拒绝。", "处理 TEST 月度晋级", { type: "warning" });
    monthlyResult.value = null;
    monthlyResult.value = await processV3MonthlyPromotion();
    if (monthlyResult.value.reason === "NOT_DUE") ElMessage.info("下一月份尚未到期");
    else if (monthlyResult.value.reason === "MORE_WORK") ElMessage.info("本批已处理，可再次执行以继续");
    else ElMessage.success("月度处理已执行，请核对结果");
  } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(`${error?.message || "月度处理结果未确认，请稍后重试核对"}${error?.code ? `（${error.code}）` : ""}`); }
  finally { monthlyWorking.value = false; }
}
async function previewNational() {
  const month = nationalMonth.value;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return ElMessage.warning("请选择有效月份");
  const request = ++nationalRequest;
  nationalWorking.value = true;
  nationalResult.value = null;
  try {
    const result = await previewV3NationalSimulation(month);
    if (request !== nationalRequest) return;
    if (!result || result.month !== month) throw new Error("模拟结果月份不一致，请重新查询");
    nationalResult.value = result;
  }
  catch (error) { if (request === nationalRequest) ElMessage.error(`${errorMessage(error)}${error && error.code ? `（${error.code}）` : ""}`); }
  finally { if (request === nationalRequest) nationalWorking.value = false; }
}
async function previewNationalSalesOnly() {
  const month = nationalMonth.value;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return ElMessage.warning("请选择有效月份");
  const request = ++nationalRequest;
  nationalWorking.value = true; nationalSalesResult.value = null;
  try {
    const result = await previewV3NationalSales(month);
    if (request !== nationalRequest) return;
    if (!result || result.month !== month || result.status !== "SALES_PREVIEW_ONLY" || result.fundDomain !== "TEST_SIMULATION") throw new Error("销售来源结果异常，请重新查询");
    nationalSalesResult.value = result;
  } catch (error) { if (request === nationalRequest) ElMessage.error(`${errorMessage(error)}${error && error.code ? `（${error.code}）` : ""}`); }
  finally { if (request === nationalRequest) nationalWorking.value = false; }
}
async function nationalRecord(write) {
  const month = nationalMonth.value;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return ElMessage.warning("请选择有效月份");
  const request = ++nationalRequest;
  nationalWorking.value = true; nationalResult.value = null;
  try {
    const response = await (write ? postV3NationalSimulation(month) : getV3NationalSimulation(month));
    if (request !== nationalRequest) return;
    if (!response.result) return ElMessage.info("该月份暂无模拟记录");
    if (response.result.month !== month) throw new Error("模拟结果月份不一致，请重新查询");
    nationalResult.value = response.result;
    if (write) ElMessage.success(response.created ? "模拟记录已生成，不可提现" : "该月模拟记录已存在");
  } catch (error) { if (request === nationalRequest) ElMessage.error(`${errorMessage(error)}${error && error.code ? `（${error.code}）` : ""}`); }
  finally { if (request === nationalRequest) nationalWorking.value = false; }
}
async function runV3Receipt() {
  const orderId = v3OrderId.value.trim();
  if (!orderId) return ElMessage.warning("请输入测试订单ID");
  v3ReceiptWorking.value = true;
  v3ReceiptResult.value = null;
  try {
    const result = await processV3DueReceipt(orderId);
    v3ReceiptResult.value = result;
    if (result.receipt.reason === "NOT_DUE") ElMessage.info("订单尚未达到7天收货期限");
    else if (!result.economicProcessingComplete) ElMessage.warning("已记录收货，但部分经济来源仍待处理；可查看结果并重试。");
    else ElMessage.success("收货来源和经济待办已处理；模拟奖励尚未正式结算。");
  } catch (error) { ElMessage.error(errorMessage(error)); }
  finally { v3ReceiptWorking.value = false; }
}
async function loadV3Rewards() {
  const result = await listV3SimulatedDirectRewards({ page: 1, pageSize: 20 });
  v3Rewards.value = result.list || [];
  v3Total.value = result.total || 0;
}
async function runV3Direct() {
  const eventId = v3EventId.value.trim();
  if (!eventId.startsWith("ORDER_RECEIVED:") || eventId.length <= "ORDER_RECEIVED:".length) return ElMessage.warning("请输入完整的收货来源ID");
  v3Working.value = true;
  try {
    const result = await processV3SimulatedDirect(eventId);
    ElMessage.success(result.created ? "模拟奖励来源已处理" : "该来源已处理");
    await loadV3Rewards();
  } catch (error) { ElMessage.error(errorMessage(error)); }
  finally { v3Working.value = false; }
}
async function refreshV3Rewards() {
  v3Working.value = true;
  try { await loadV3Rewards(); }
  catch (error) { ElMessage.error(errorMessage(error)); }
  finally { v3Working.value = false; }
}
const result = ref(null);
const replacementSubmitting = ref(false);
const replacementResult = ref(null);
const traversalSubmitting = ref(false);
const traversalResult = ref(null);
const upgradeSubmitting = ref("");
const upgradeResult = ref(null);
const replacementForm = reactive({ anchorUserId: "a8add1456a96d40301308ebb57315f2a" });
const form = reactive({
  userId: "a8add1456a96d40301308ebb57315f2a",
  amountYuan: "1999.80",
  scenarioKey: "REJECT_FLOW_V1"
});
const scenarioOptions = [
  { value: "NORMAL_FLOW_V1", label: "正常结算" },
  { value: "REJECT_FLOW_V1", label: "驳回解冻" }
];
const upgradeScenarios = [
  { key: "DIRECT_9_V1", label: "9名有效直属升区代" },
  { key: "SAME_DIRECT_9_ORDERS_V1", label: "同一直属9单反例" },
  { key: "TEAM_100K_V1", label: "10万元团队业绩升区代" },
  { key: "DISTRICT_TO_CITY_V1", label: "区代升市代" },
  { key: "CITY_TO_PROVINCE_V1", label: "市代升省代" },
  { key: "NO_SKIP_V1", label: "不跳级验证" },
  { key: "INACTIVE_NO_UPGRADE_V1", label: "INACTIVE禁止晋级" }
];

function maskUserId(userId) {
  const value = String(userId || "").trim();
  if (value.length <= 10) return value ? `${value.slice(0, 2)}***${value.slice(-2)}` : "-";
  return `${value.slice(0, 6)}****${value.slice(-6)}`;
}

function errorMessage(error) {
  if (error && error.code === "ADMIN_REQUIRED") return "当前后台登录身份未被 TEST 环境授权，请检查测试管理员配置。";
  if (error && error.code === "PRODUCTION_ENVIRONMENT_FORBIDDEN") return "生产环境禁止执行测试工具。";
  if (error && error.code === "UPGRADE_TEST_TRANSACTION_RETRYABLE") return "数据库持续繁忙，已停止自动重试；当前进度已保留，请稍后重新点击继续。";
  return error && error.message || "测试奖励生成失败，请稍后重试。";
}

async function submit() {
  const userId = form.userId.trim();
  const amountFen = yuanToFen(form.amountYuan);
  if (!userId) return ElMessage.warning("请输入用户ID");
  if (!amountFen || amountFen > 1000000) return ElMessage.warning("测试奖励金额必须大于0且不超过10,000元");
  submitting.value = true;
  result.value = null;
  try {
    const response = await createSettlementTestReward(userId, amountFen, form.scenarioKey);
    result.value = { amountFen, userId: maskUserId(userId), scenarioKey: form.scenarioKey, idempotent: response.idempotent === true };
    ElMessage.success(response.idempotent ? "幂等验证通过，未重复增加可申请结算金额" : "测试奖励已生成");
  } catch (error) {
    ElMessage.error(errorMessage(error));
  } finally {
    submitting.value = false;
  }
}

async function prepareReplacement() {
  const anchorUserId = replacementForm.anchorUserId.trim();
  if (!anchorUserId) return ElMessage.warning("请输入真实测试用户ID");
  replacementSubmitting.value = true;
  replacementResult.value = null;
  try {
    replacementResult.value = await prepareReplacementTestScenario(anchorUserId);
    ElMessage.success(replacementResult.value.summary.created ? "顶替测试树已初始化" : "顶替测试树已存在，未重复创建");
  } catch (error) {
    if (error && error.code === "SCENARIO_ALREADY_USED") ElMessage.warning("该顶替测试场景已进入正式流程，不会自动重置");
    else ElMessage.error(errorMessage(error));
  } finally {
    replacementSubmitting.value = false;
  }
}

async function runInactiveTraversal() {
  traversalSubmitting.value = true;
  traversalResult.value = null;
  try {
    traversalResult.value = await createInactiveTraversalTestOrder();
    ElMessage.success(traversalResult.value.alreadyProcessed ? "幂等验证通过，未重复处理" : "INACTIVE穿透测试订单已处理");
  } catch (error) {
    ElMessage.error(errorMessage(error));
  } finally {
    traversalSubmitting.value = false;
  }
}

async function runUpgradeScenario(item) {
  upgradeSubmitting.value = item.key;
  upgradeResult.value = null;
  try {
    upgradeResult.value = await completeUpgradeTestScenario(
      item.key,
      (progress) => { upgradeResult.value = progress; },
      () => { ElMessage.warning("数据库繁忙，正在重试当前验证步骤……"); }
    );
    ElMessage.success(upgradeResult.value.alreadyProcessed ? "幂等验证通过，未重复处理" : `${item.label}已完成`);
  } catch (error) {
    ElMessage.error(errorMessage(error));
  } finally {
    upgradeSubmitting.value = "";
  }
}
</script>

<template>
  <section class="page-shell">
    <PageHeader title="测试工具" description="仅用于 TEST 环境业务闭环验证，不生成真实订单或真实资金数据。" />
    <el-alert class="section-alert" type="warning" :closable="false" show-icon title="当前页面仅连接 TEST CloudBase。测试奖励会写入测试账本，请使用明确的测试用户。" />
    <el-alert class="section-alert" type="info" :closable="false" show-icon title="旧初始化和造数工具处于只读隔离；其他 V3 入口请以各自的状态提示为准。" />
    <el-card shadow="never" class="form-card test-tool-card">
      <template #header><div class="section-title"><h2>TEST 月度晋级处理</h2><span>管理员手动执行</span></div></template>
      <p class="tool-description">TEST 自动月度任务已启用；也可在此手动处理。服务端选择下一到期月份并分批处理，前置控制未就绪时不会执行。</p>
      <el-button type="primary" :loading="monthlyWorking" @click="processMonthly">处理下一到期月份</el-button>
      <p v-if="monthlyResult">月份：{{ monthlyResult.month }}；结果：{{ ({ NOT_DUE: '尚未到期', MORE_WORK: '仍有待处理项', ALREADY_COMPLETE: '此前已完成' })[monthlyResult.reason] || (monthlyResult.completed ? '已完成' : '已处理') }}；本批处理：{{ monthlyResult.processed ?? 0 }}</p>
    </el-card>
    <el-card shadow="never" class="form-card test-tool-card">
      <template #header><div class="section-title"><h2>V3 模拟周结</h2><span>仅 TEST 模拟，不可提现</span></div></template>
      <p class="tool-description">选择周三结算日，来源和控制条件齐备后分批处理；此操作不生成正式奖励。</p>
      <el-date-picker v-model="weeklyDate" type="date" value-format="YYYY-MM-DD" placeholder="选择周三结算日" :disabled="weeklyWorking" />
      <el-button type="primary" :loading="weeklyWorking" @click="processWeekly">处理模拟周结</el-button>
      <el-button :loading="weeklyLoading" @click="loadWeeklyRows(1)">查看模拟明细</el-button>
      <p v-if="weeklyResult">结算日：{{ weeklyResult.settlementDate }}；结果：{{ weeklyResult.reason === 'MORE_WORK' ? '仍有待处理项' : (weeklyResult.completed ? '已完成' : weeklyResult.reason || '已处理') }}；本批处理：{{ weeklyResult.processed ?? 0 }}</p>
      <template v-if="weeklyLoadedDate">
        <p>结算日 {{ weeklyLoadedDate }}：共 {{ weeklyTotal }} 条模拟记录，不能提现。</p>
        <el-table :data="weeklyRows" empty-text="暂无模拟记录">
          <el-table-column prop="beneficiaryMemberId" label="会员 ID" min-width="200" />
          <el-table-column prop="type" label="奖励类型" width="120" />
          <el-table-column label="模拟金额（元）" width="150"><template #default="scope">{{ fenToYuan(scope.row.amountFen) }}</template></el-table-column>
          <el-table-column label="来源核验" width="120">
            <template #default="{ row }">
              <el-tag v-if="row.simulationStatus === 'COMPLETE'" type="success">已核验</el-tag>
              <el-tag v-else-if="row.simulationStatus === 'PROCESSING'" type="info">周结处理中</el-tag>
              <el-tag v-else type="warning">待核验</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="平级奖" width="190"><template #default="scope"><template v-if="scope.row.type === 'TEAM'"><el-button link type="primary" :loading="peerLoading" @click="previewPeer(scope.row)">模拟预览</el-button><el-button link type="primary" :loading="peerLoading" @click="postPeer(scope.row)">记录模拟奖</el-button></template></template></el-table-column>
        </el-table>
        <p v-if="peerResult">{{ peerResult.eligible ? `模拟平级奖 ¥${fenToYuan(peerResult.amountFen)}，受益会员 ${peerResult.beneficiaryMemberId}，归属 ${peerResult.month}` : (peerResult.reason === 'NO_DIRECT_PARENT' ? '无直属上级，不产生平级奖' : '直属上下级等级不符合平级奖条件') }}；{{ peerResult.recorded ? '模拟记录' : '仅供预览' }}，不可提现。</p>
        <el-pagination v-if="weeklyTotal > 20" layout="prev, pager, next" :current-page="weeklyPage" :page-size="20" :total="weeklyTotal" @current-change="loadWeeklyRows" />
      </template>
    </el-card>
    <el-card shadow="never" class="form-card test-tool-card">
      <template #header><div class="section-title"><h2>历史结算测试奖励</h2><span>已停用</span></div></template>
      <el-alert title="旧测试入口已停用，请使用下方 V3 模拟奖励；模拟奖励不可提现。" type="info" :closable="false" show-icon />
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="用户ID"><el-input v-model="form.userId" maxlength="128" autocomplete="off" /></el-form-item>
        <el-form-item label="测试奖励金额（元）"><el-input v-model="form.amountYuan" inputmode="decimal" maxlength="10" /><div class="upload-tip">金额必须大于0且不超过10,000元。</div></el-form-item>
        <el-form-item label="测试场景"><el-select v-model="form.scenarioKey" style="width:100%;max-width:440px"><el-option v-for="option in scenarioOptions" :key="option.value" :label="`${option.label} · ${option.value}`" :value="option.value" /></el-select></el-form-item>
        <el-button type="primary" disabled>生成测试奖励</el-button>
      </el-form>
      <el-result v-if="result" icon="success" :title="result.idempotent ? '幂等验证通过' : '测试奖励已生成'">
        <template #sub-title><div class="result-lines"><span>场景：{{ result.scenarioKey }}</span><span>金额：¥{{ fenToYuan(result.amountFen) }}</span><span>用户ID：{{ result.userId }}</span><span v-if="result.idempotent">本次调用未重复增加可申请结算金额</span></div></template>
      </el-result>
    </el-card>
    <el-card shadow="never" class="form-card test-tool-card replacement-card">
      <template #header><div class="section-title"><h2>全国双池模拟</h2><span>不产生正式奖励</span></div></template>
      <p class="tool-description">可预览、生成和查询已封存月份的测试模拟结果；不会进入正式账本或可提现余额。</p>
      <el-date-picker v-model="nationalMonth" type="month" value-format="YYYY-MM" placeholder="选择月份" />
      <el-button :loading="nationalWorking" @click="previewNationalSalesOnly">核验全国销售 N</el-button>
      <el-button type="primary" :loading="nationalWorking" @click="previewNational">预览模拟分配</el-button>
      <el-button :loading="nationalWorking" @click="nationalRecord(true)">生成模拟记录</el-button>
      <el-button :loading="nationalWorking" @click="nationalRecord(false)">查询模拟记录</el-button>
      <el-alert v-if="nationalSalesResult" :title="`${nationalSalesResult.month} 已核验 ${nationalSalesResult.eventCount} 笔，模拟销售额 N 为 ¥${fenToYuan(nationalSalesResult.salesFen)}；此结果不是双池分配。`" type="info" :closable="false" show-icon />
      <template v-if="nationalResult">
        <el-descriptions :column="2" border>
          <el-descriptions-item label="月份">{{ nationalResult.month }}</el-descriptions-item>
          <el-descriptions-item label="收货来源">{{ nationalResult.eventCount }} 笔</el-descriptions-item>
          <el-descriptions-item label="全国模拟销售额 N">¥{{ fenToYuan(nationalResult.salesFen) }}</el-descriptions-item>
          <el-descriptions-item label="达标人数">{{ nationalResult.allocations.length }}</el-descriptions-item>
          <el-descriptions-item label="A 池预算">¥{{ fenToYuan(nationalResult.poolAFen) }}</el-descriptions-item>
          <el-descriptions-item label="B 池预算">¥{{ fenToYuan(nationalResult.poolBFen) }}</el-descriptions-item>
          <el-descriptions-item label="A 池未分配">¥{{ fenToYuan(nationalResult.unallocatedAFen) }}</el-descriptions-item>
          <el-descriptions-item label="B 池未分配">¥{{ fenToYuan(nationalResult.unallocatedBFen) }}</el-descriptions-item>
        </el-descriptions>
        <el-table :data="nationalResult.allocations" border>
          <el-table-column prop="memberId" label="会员ID" min-width="180" />
          <el-table-column label="A 池"><template #default="{ row }">¥{{ fenToYuan(row.poolAFen) }}</template></el-table-column>
          <el-table-column label="B 池"><template #default="{ row }">¥{{ fenToYuan(row.poolBFen) }}</template></el-table-column>
          <el-table-column label="模拟合计"><template #default="{ row }">¥{{ fenToYuan(row.totalFen) }}</template></el-table-column>
        </el-table>
      </template>
    </el-card>
    <el-card shadow="never" class="form-card test-tool-card replacement-card">
      <template #header><div class="section-title"><h2>V3 到期收货测试</h2><span>仅测试环境</span></div></template>
      <p class="tool-description">仅处理已发货满7天的 V3 订单；模拟奖励不计入正式可提现余额。</p>
      <el-input v-model="v3OrderId" placeholder="测试订单ID" />
      <el-button type="primary" :loading="v3ReceiptWorking" @click="runV3Receipt">处理到期订单</el-button>
      <el-descriptions v-if="v3ReceiptResult" :column="1" border>
        <el-descriptions-item label="收货来源">{{ v3ReceiptResult.receipt.eventId || v3ReceiptResult.receipt.reason }}</el-descriptions-item>
        <el-descriptions-item v-if="v3ReceiptResult.processing" label="终身业绩">{{ v3ReceiptResult.processing.lifetime.success ? '已处理' : v3ReceiptResult.processing.lifetime.code }}</el-descriptions-item>
        <el-descriptions-item v-if="v3ReceiptResult.processing" label="晋级直属资格">{{ v3ReceiptResult.processing.directRecruit ? (v3ReceiptResult.processing.directRecruit.success ? '已处理' : v3ReceiptResult.processing.directRecruit.code) : '尚未接入' }}</el-descriptions-item>
        <el-descriptions-item v-if="v3ReceiptResult.processing" label="直属模拟奖励">{{ v3ReceiptResult.processing.directSimulation.success ? '已处理' : v3ReceiptResult.processing.directSimulation.code }}</el-descriptions-item>
        <el-descriptions-item v-if="v3ReceiptResult.processing" label="全国销售模拟来源">{{ v3ReceiptResult.processing.nationalSimulation.success ? '已处理' : v3ReceiptResult.processing.nationalSimulation.code }}</el-descriptions-item>
        <el-descriptions-item v-if="v3ReceiptResult.processing" label="团队模拟来源">{{ v3ReceiptResult.processing.marketSimulation ? (v3ReceiptResult.processing.marketSimulation.success ? '已处理' : v3ReceiptResult.processing.marketSimulation.code) : '尚未接入' }}</el-descriptions-item>
      </el-descriptions>
    </el-card>
    <el-card shadow="never" class="form-card test-tool-card replacement-card">
      <template #header><div class="section-title"><h2>人员顶替测试场景</h2><span>只准备隔离用户树和历史归属数据</span></div></template>
      <p class="tool-description">将 C → D 隔离测试链挂到真实测试用户 B 下，E 保持独立。不会修改 B 的身份、上级或财务数据。</p>
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="真实测试用户 B"><el-input v-model="replacementForm.anchorUserId" maxlength="128" autocomplete="off" /></el-form-item>
      </el-form>
      <el-button type="primary" disabled>初始化顶替测试树</el-button>
      <el-descriptions v-if="replacementResult" class="replacement-result" :column="2" border>
        <el-descriptions-item label="B / 真实测试用户">{{ maskUserId(replacementResult.users.B) }}</el-descriptions-item>
        <el-descriptions-item label="C / 原成员">{{ replacementResult.users.C }}</el-descriptions-item>
        <el-descriptions-item label="D / 原有下级">{{ replacementResult.users.D }}</el-descriptions-item>
        <el-descriptions-item label="E / 新成员">{{ replacementResult.users.E }}</el-descriptions-item>
        <el-descriptions-item label="C 识别信息">{{ replacementResult.identifiers.C.userId }} / {{ replacementResult.identifiers.C.inviteCode }}</el-descriptions-item>
        <el-descriptions-item label="E 识别信息">{{ replacementResult.identifiers.E.userId }} / {{ replacementResult.identifiers.E.inviteCode }}</el-descriptions-item>
      </el-descriptions>
    </el-card>
    <el-card shadow="never" class="form-card test-tool-card replacement-card">
      <template #header><div class="section-title"><h2>INACTIVE穿透验证</h2><span>复用正式业绩与奖励处理器</span></div></template>
      <p class="tool-description">为 TEST_REPL_D 创建固定的9999测试业务，验证历史链保留、INACTIVE跳过和ACTIVE祖先继续处理。</p>
      <el-button type="primary" disabled>触发D顶替后测试订单</el-button>
      <el-descriptions v-if="traversalResult" class="replacement-result" :column="1" border>
        <el-descriptions-item label="订单">{{ traversalResult.after.orderId }}</el-descriptions-item>
        <el-descriptions-item label="祖先链">{{ traversalResult.after.ancestorUserIds.join(' → ') || '-' }}</el-descriptions-item>
        <el-descriptions-item label="跳过的INACTIVE用户">{{ traversalResult.after.skippedInactiveUserIds.join('、') || '-' }}</el-descriptions-item>
        <el-descriptions-item label="直属奖励受益人">{{ traversalResult.after.beneficiaries.direct || '本单不产生' }}</el-descriptions-item>
        <el-descriptions-item label="市代受益人">{{ traversalResult.after.beneficiaries.city || '无' }}</el-descriptions-item>
        <el-descriptions-item label="省代受益人">{{ traversalResult.after.beneficiaries.province || '无' }}</el-descriptions-item>
        <el-descriptions-item label="符合累计条件的ACTIVE祖先">{{ (traversalResult.after.eligibleActiveAncestorUserIds || []).join('、') || '-' }}</el-descriptions-item>
        <el-descriptions-item label="已确认新增业绩祖先">{{ (traversalResult.after.persistedPerformanceAncestorUserIds || []).join('、') || '-' }}</el-descriptions-item>
        <el-descriptions-item v-if="(traversalResult.after.missingPerformanceAncestorUserIds || []).length" label="未确认落账祖先">
          <el-text type="danger">{{ traversalResult.after.missingPerformanceAncestorUserIds.join('、') }}</el-text>
        </el-descriptions-item>
      </el-descriptions>
    </el-card>
    <el-card shadow="never" class="form-card test-tool-card replacement-card">
      <template #header><div class="section-title"><h2>身份晋级验证</h2><span>调用正式业绩与晋级评估器</span></div></template>
      <p class="tool-description">七个场景使用完全隔离的 UPGRADE_TEST 用户与确定性业务输入，并区分有效直属人数与直属有效订单笔数。</p>
      <div class="upgrade-actions">
        <el-button v-for="item in upgradeScenarios" :key="item.key" type="primary" plain disabled>{{ item.label }}</el-button>
      </div>
      <el-descriptions v-if="upgradeResult" class="replacement-result" :column="2" border>
        <el-descriptions-item label="处理进度">{{ upgradeResult.completedOrders }} / {{ upgradeResult.totalOrders }}</el-descriptions-item>
        <el-descriptions-item label="场景状态">{{ upgradeResult.scenarioCompleted ? '验证完成' : '处理中' }}</el-descriptions-item>
        <el-descriptions-item label="用户">{{ upgradeResult.userId }}</el-descriptions-item>
        <el-descriptions-item label="场景">{{ upgradeResult.scenarioKey }}</el-descriptions-item>
        <el-descriptions-item label="升级前永久身份">{{ upgradeResult.before.identityLevel }}</el-descriptions-item>
        <el-descriptions-item label="升级后永久身份">{{ upgradeResult.after.identityLevel }}</el-descriptions-item>
        <el-descriptions-item label="升级前结算等级">{{ upgradeResult.before.settlementLevel }}</el-descriptions-item>
        <el-descriptions-item label="升级后结算等级">{{ upgradeResult.after.settlementLevel }}</el-descriptions-item>
        <el-descriptions-item label="触发条件">{{ upgradeResult.trigger }}</el-descriptions-item>
        <el-descriptions-item label="有效直属人数">{{ upgradeResult.after.qualifiedDirectMemberCount }}</el-descriptions-item>
        <el-descriptions-item label="直属有效订单笔数">{{ upgradeResult.after.directValidOrderCount }}</el-descriptions-item>
        <el-descriptions-item label="团队业绩（分）">{{ upgradeResult.after.teamPerformanceFen }}</el-descriptions-item>
        <el-descriptions-item label="直属市代+">{{ upgradeResult.after.directCityAgentCount }}</el-descriptions-item>
        <el-descriptions-item label="升级记录">{{ upgradeResult.upgradeRecordIds.join('、') || '-' }}</el-descriptions-item>
        <el-descriptions-item label="幂等返回">{{ upgradeResult.alreadyProcessed ? '是' : '否' }}</el-descriptions-item>
      </el-descriptions>
    </el-card>
    <el-card shadow="never" class="form-card test-tool-card replacement-card">
      <template #header><div class="section-title"><h2>V3 直属奖励模拟</h2><span>仅测试数据</span></div></template>
      <p class="tool-description">按已确认的 V3 收货来源生成模拟奖励。模拟金额不能提现。</p>
      <el-input v-model="v3EventId" placeholder="ORDER_RECEIVED:订单ID" />
      <div class="upgrade-actions"><el-button type="primary" :loading="v3Working" @click="runV3Direct">处理来源</el-button><el-button :disabled="v3Working" @click="refreshV3Rewards">刷新记录</el-button></div>
      <p class="tool-description">共 {{ v3Total }} 条，展示最近 20 条</p>
      <el-table :data="v3Rewards"><el-table-column prop="orderId" label="订单ID" /><el-table-column prop="beneficiaryMemberId" label="会员ID" /><el-table-column label="模拟金额"><template #default="{ row }">¥{{ fenToYuan(row.amountFen) }}</template></el-table-column><el-table-column prop="settlementDate" label="周结日" /></el-table>
    </el-card>
  </section>
</template>

<style scoped>
.test-tool-card { max-width: 720px; }
.test-tool-card .el-input { max-width: 440px; }
.result-lines { display: grid; gap: 6px; }
.replacement-card { margin-top: 18px; }
.tool-description { color: var(--ui-text-secondary); line-height: 1.7; margin: 0 0 18px; }
.replacement-result { margin-top: 20px; }
.upgrade-actions { display: flex; flex-wrap: wrap; gap: 12px; }
</style>
