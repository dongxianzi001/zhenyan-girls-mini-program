<script setup>
import { reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import { completeUpgradeTestScenario, createInactiveTraversalTestOrder, createSettlementTestReward, prepareReplacementTestScenario } from "../services/test-tools";
import { fenToYuan, yuanToFen } from "../utils/money";

const submitting = ref(false);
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
    <el-card shadow="never" class="form-card test-tool-card">
      <template #header><div class="section-title"><h2>结算闭环测试奖励</h2><span>重复提交相同参数用于验证幂等</span></div></template>
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="用户ID"><el-input v-model="form.userId" maxlength="128" autocomplete="off" /></el-form-item>
        <el-form-item label="测试奖励金额（元）"><el-input v-model="form.amountYuan" inputmode="decimal" maxlength="10" /><div class="upload-tip">金额必须大于0且不超过10,000元。</div></el-form-item>
        <el-form-item label="测试场景"><el-select v-model="form.scenarioKey" style="width:100%;max-width:440px"><el-option v-for="option in scenarioOptions" :key="option.value" :label="`${option.label} · ${option.value}`" :value="option.value" /></el-select></el-form-item>
        <el-button type="primary" :loading="submitting" @click="submit">生成测试奖励</el-button>
      </el-form>
      <el-result v-if="result" icon="success" :title="result.idempotent ? '幂等验证通过' : '测试奖励已生成'">
        <template #sub-title><div class="result-lines"><span>场景：{{ result.scenarioKey }}</span><span>金额：¥{{ fenToYuan(result.amountFen) }}</span><span>用户ID：{{ result.userId }}</span><span v-if="result.idempotent">本次调用未重复增加可申请结算金额</span></div></template>
      </el-result>
    </el-card>
    <el-card shadow="never" class="form-card test-tool-card replacement-card">
      <template #header><div class="section-title"><h2>人员顶替测试场景</h2><span>只准备隔离用户树和历史归属数据</span></div></template>
      <p class="tool-description">将 C → D 隔离测试链挂到真实测试用户 B 下，E 保持独立。不会修改 B 的身份、上级或财务数据。</p>
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="真实测试用户 B"><el-input v-model="replacementForm.anchorUserId" maxlength="128" autocomplete="off" /></el-form-item>
      </el-form>
      <el-button type="primary" :loading="replacementSubmitting" @click="prepareReplacement">初始化顶替测试树</el-button>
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
      <el-button type="primary" :loading="traversalSubmitting" @click="runInactiveTraversal">触发D顶替后测试订单</el-button>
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
        <el-button v-for="item in upgradeScenarios" :key="item.key" type="primary" plain :loading="upgradeSubmitting === item.key" :disabled="Boolean(upgradeSubmitting)" @click="runUpgradeScenario(item)">{{ item.label }}</el-button>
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
