<script setup>
import { onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import { adminEnvironment } from "../config/environment";
import { uploadPaymentQr } from "../services/order";
import { getV3OperationsSettings, listV3SettingsAudit, saveV3OperationsSettings } from "../services/settings";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";
import { fenToYuan } from "../utils/money";
import { resolveCloudFileUrl } from "../utils/cloud-file";

const formal = adminEnvironment.environmentName === "production";
const labels = { lowStockThreshold: "库存预警", qrCodeImage: "收款码", instructions: "付款说明", withdrawEnabled: "提现申请" };
const form = reactive({ lowStockThreshold: null, qrCodeImage: "", instructions: "", withdrawEnabled: false });
const settings = ref(null);
const loading = ref(false), saving = ref(false), uploading = ref(false);
const errorText = ref(""), preview = ref("");
const auditLoading = ref(false), auditError = ref(""), auditRows = ref([]), auditPage = ref(1), auditTotal = ref(0);
let auditRevision = 0;

async function refreshPreview() {
  preview.value = form.qrCodeImage ? await resolveCloudFileUrl(form.qrCodeImage).catch(() => "") : "";
}

async function load() {
  loading.value = true; errorText.value = "";
  try {
    const result = await getV3OperationsSettings();
    if (result.formal !== formal) throw new Error("运营设置所属环境不匹配");
    settings.value = result;
    for (const key of Object.keys(form)) form[key] = result[key];
    await refreshPreview();
  } catch (error) {
    settings.value = null;
    errorText.value = friendlyError(error, "运营设置读取失败");
  } finally { loading.value = false; }
}

async function loadAudit() {
  const revision = ++auditRevision;
  auditLoading.value = true; auditError.value = "";
  try {
    const result = await listV3SettingsAudit(auditPage.value);
    if (result.formal !== formal) throw new Error("操作记录所属环境不匹配");
    if (revision === auditRevision) { auditRows.value = result.list; auditTotal.value = result.total; }
  } catch (error) {
    if (revision === auditRevision) auditError.value = friendlyError(error, "操作记录读取失败");
  } finally { if (revision === auditRevision) auditLoading.value = false; }
}

function showAuditValue(key, value) {
  if (key === "withdrawEnabled") return value ? "开启" : "关闭";
  if (key === "qrCodeImage") return value ? `图片编号 ${value}` : "未设置";
  return value === "" ? "未设置" : String(value);
}

async function upload({ file, onSuccess, onError }) {
  if (saving.value || uploading.value) return;
  if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 4 * 1024 * 1024) {
    onError(new Error("INVALID_PAYMENT_QR"));
    return ElMessage.error("请选择 4MB 以内的 JPG 或 PNG 图片");
  }
  uploading.value = true;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const result = await uploadPaymentQr(btoa(binary), file.type, true);
    form.qrCodeImage = result.fileID;
    await refreshPreview();
    onSuccess(result);
  } catch (error) {
    onError(error);
    ElMessage.error(friendlyError(error, "收款二维码上传失败"));
  } finally { uploading.value = false; }
}

async function save() {
  if (!settings.value || loading.value || saving.value || uploading.value) return;
  if (!Number.isSafeInteger(form.lowStockThreshold) || form.lowStockThreshold < 0) return ElMessage.warning("请填写有效的库存预警阈值");
  const changes = {}, expected = {};
  for (const key of Object.keys(form)) {
    if (form[key] !== settings.value[key]) { changes[key] = form[key]; expected[key] = settings.value[key]; }
  }
  if (!Object.keys(changes).length) return ElMessage.info("没有需要保存的更改");
  saving.value = true;
  try {
    if (formal && ("withdrawEnabled" in changes || "qrCodeImage" in changes)) {
      const impact = [];
      if ("withdrawEnabled" in changes) impact.push(changes.withdrawEnabled ? "开启会员提现申请" : "暂停新的会员提现申请");
      if ("qrCodeImage" in changes) impact.push("更换会员付款时展示的收款二维码");
      try { await ElMessageBox.confirm(`确认${impact.join("，并")}？`, "保存运营设置", { type: "warning" }); }
      catch { return; }
    }
    const result = await saveV3OperationsSettings(changes, expected);
    if (result.formal !== formal) throw new Error("设置保存结果待核对");
    settings.value = result;
    for (const key of Object.keys(form)) form[key] = result[key];
    await refreshPreview();
    ElMessage.success("运营设置已保存");
    auditPage.value = 1;
    await loadAudit();
  } catch (error) { ElMessage.error(friendlyError(error, "保存失败，请刷新核对")); }
  finally { saving.value = false; }
}

onMounted(() => { load(); loadAudit(); });
</script>

<template>
  <section class="page-shell">
    <PageHeader title="运营设置" description="维护库存预警、会员付款资料和提现申请开关。" />
    <div class="section-card" v-loading="loading">
      <el-alert v-if="errorText" :title="errorText" type="error" :closable="false"><el-button link @click="load">重试</el-button></el-alert>
      <el-form v-else-if="settings" label-position="top" :disabled="saving || uploading">
        <el-form-item label="库存预警阈值">
          <el-input-number v-model="form.lowStockThreshold" :min="0" :max="100000" :precision="0" />
          <span class="field-help">V3 商品库存低于或等于该值时列入预警。</span>
        </el-form-item>
        <el-form-item label="会员付款二维码">
          <div class="qr-row">
            <img v-if="preview" :src="preview" alt="当前收款二维码" />
            <span v-else>{{ form.qrCodeImage ? '收款码预览暂不可用' : '尚未配置收款码' }}</span>
            <el-upload v-if="settings.canManagePayment" :show-file-list="false" :http-request="upload" accept="image/jpeg,image/png">
              <el-button :loading="uploading" :disabled="saving">上传二维码</el-button>
            </el-upload>
          </div>
        </el-form-item>
        <el-form-item label="付款说明">
          <el-input v-model="form.instructions" type="textarea" maxlength="300" show-word-limit :disabled="!settings.canManagePayment" />
          <span v-if="!formal" class="field-help">TEST 中的收款配置仅用于后台验收。</span>
        </el-form-item>
        <el-form-item label="开放提现申请">
          <el-switch v-model="form.withdrawEnabled" :disabled="!settings.canManageWithdraw" />
          <span class="field-help">{{ formal ? '暂停后，已提交的申请仍可继续处理。' : 'TEST 开关用于后台验收。' }}</span>
        </el-form-item>
        <el-form-item label="最低提现金额"><strong>¥{{ fenToYuan(settings.minimumAmountFen) }}</strong></el-form-item>
        <el-form-item label="管理员权限">
          <span>电脑后台管理员 {{ settings.pcAdminCount }} 名，小程序管理员 {{ settings.miniProgramAdminCount }} 名</span>
        </el-form-item>
        <el-button type="primary" :loading="saving" @click="save">保存设置</el-button>
        <el-button :disabled="saving || uploading" @click="load">重新加载</el-button>
      </el-form>
    </div>
    <div class="section-card" v-loading="auditLoading">
      <div class="section-title"><h2>设置变更记录</h2></div>
      <el-alert v-if="auditError" :title="auditError" type="error" :closable="false"><el-button link @click="loadAudit">重试</el-button></el-alert>
      <el-table v-else-if="auditRows.length" :data="auditRows" row-key="_id">
        <el-table-column label="变更" min-width="270">
          <template #default="{ row }">
            <div v-for="(value, key) in row.after" :key="key">{{ labels[key] }}：{{ showAuditValue(key, row.before[key]) }} → {{ showAuditValue(key, value) }}</div>
          </template>
        </el-table-column>
        <el-table-column prop="operatorIdMasked" label="操作人编号" width="150" />
        <el-table-column label="时间" width="170"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
      </el-table>
      <p v-else-if="!auditLoading">暂无设置变更</p>
      <div v-if="!auditError && auditTotal > 20" class="pagination"><el-pagination v-model:current-page="auditPage" :total="auditTotal" :page-size="20" layout="prev, pager, next" @current-change="loadAudit" /></div>
    </div>
  </section>
</template>

<style scoped>
.qr-row { display: flex; gap: 16px; align-items: center; }
.qr-row img { width: 112px; height: 112px; object-fit: contain; }
.field-help { margin-left: 10px; color: var(--ui-text-secondary); }
</style>
