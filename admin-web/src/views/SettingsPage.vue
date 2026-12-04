<script setup>
import { onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import { getSettings, saveOperationalSettings } from "../services/settings";
import { uploadPaymentQr } from "../services/order";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { friendlyError } from "../utils/errors";

const loading = ref(true);
const loaded = ref(false);
const saving = ref(false);
const settingsChanged = ref(false);
const safety = ref({ pcAdminCount: 0, miniProgramAdminCount: 0, environment: "当前云环境" });
const agentRules = ref(null);
const paymentQrPreview = ref("");
const paymentQrUploading = ref(false);
let savedOperational = null;
const form = reactive({ lowStockThreshold: 5, paymentQrImage: "", paymentInstructions: "", withdrawEnabled: false, withdrawMinimumYuan: "100.00", withdrawMaximumYuan: "", rewardV21EffectiveAt: "" });

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer); let binary = "";
  bytes.forEach((value) => { binary += String.fromCharCode(value); });
  return btoa(binary);
}

async function refreshPaymentQrPreview() {
  paymentQrPreview.value = form.paymentQrImage ? await resolveCloudFileUrl(form.paymentQrImage).catch(() => "") : "";
}

async function uploadQr(option) {
  const file = option.file.raw || option.file;
  if (!file || file.size > 5 * 1024 * 1024) return ElMessage.error("请选择 5MB 以内的 JPG 或 PNG 图片");
  paymentQrUploading.value = true;
  try {
    const result = await uploadPaymentQr(arrayBufferToBase64(await file.arrayBuffer()), file.type);
    form.paymentQrImage = result.fileID;
    await refreshPaymentQrPreview();
    option.onSuccess(result);
  } catch (error) {
    console.error("[settings] payment QR upload failed", error);
    option.onError(error);
    ElMessage.error("付款二维码上传失败，请检查图片格式和网络后重试");
  } finally { paymentQrUploading.value = false; }
}

async function load() {
  loading.value = true;
  loaded.value = false;
  try { const settings = await getSettings(); const rules = settings.withdrawRules || {}; const payment = settings.thirdPartyPayment || {}; const rewardRules = settings.rewardRules || {}; Object.assign(form, { lowStockThreshold: settings.lowStockThreshold, paymentQrImage: payment.qrCodeImage || "", paymentInstructions: payment.instructions || "", withdrawEnabled: rules.enabled === true, withdrawMinimumYuan: ((Number(rules.minimumAmountFen) || 0) / 100).toFixed(2), withdrawMaximumYuan: Number(rules.maximumAmountFen) > 0 ? (Number(rules.maximumAmountFen) / 100).toFixed(2) : "", rewardV21EffectiveAt: rewardRules.v21EffectiveAt || "" }); await refreshPaymentQrPreview(); safety.value = { pcAdminCount: settings.pcAdminCount, miniProgramAdminCount: settings.miniProgramAdminCount, environment: settings.environment }; agentRules.value = settings.agentQualificationRules; savedOperational = { lowStockThreshold: Number(form.lowStockThreshold), qrCodeImage: form.paymentQrImage, instructions: form.paymentInstructions.trim() }; settingsChanged.value = false; loaded.value = true; return true; } catch (error) { ElMessage.error(friendlyError(error, "系统设置加载失败，请稍后重试")); return false; } finally { loading.value = false; }
}
async function reloadChangedSettings() {
  try {
    await ElMessageBox.confirm("重新加载会放弃当前未保存的修改，是否继续？", "加载最新设置", { type: "warning", confirmButtonText: "重新加载", cancelButtonText: "保留修改" });
  } catch (_) { return; }
  await load();
}
async function save() {
  if (!loaded.value || loading.value || saving.value || paymentQrUploading.value) return;
  if (!Number.isInteger(Number(form.lowStockThreshold)) || Number(form.lowStockThreshold) < 0 || Number(form.lowStockThreshold) > 100000) return ElMessage.warning("库存预警阈值必须是0到100000之间的整数");
  const changes = {};
  if (Number(form.lowStockThreshold) !== savedOperational.lowStockThreshold) changes.lowStockThreshold = Number(form.lowStockThreshold);
  const payment = { qrCodeImage: form.paymentQrImage, instructions: form.paymentInstructions.trim() };
  if (payment.qrCodeImage !== savedOperational.qrCodeImage || payment.instructions !== savedOperational.instructions) changes.thirdPartyPayment = payment;
  if (!Object.keys(changes).length) return ElMessage.info("没有需要保存的更改");
  const expected = {};
  if (Object.prototype.hasOwnProperty.call(changes, "lowStockThreshold")) expected.lowStockThreshold = savedOperational.lowStockThreshold;
  if (Object.prototype.hasOwnProperty.call(changes, "thirdPartyPayment")) expected.thirdPartyPayment = { qrCodeImage: savedOperational.qrCodeImage, instructions: savedOperational.instructions };
  saving.value = true;
  try { await saveOperationalSettings(changes, expected); if (await load()) ElMessage.success("设置已保存"); else ElMessage.warning("设置已提交，但最新配置读取失败，请重新加载核对"); } catch (error) { if (error && error.code === "SETTINGS_CHANGED") settingsChanged.value = true; ElMessage.error(friendlyError(error, "设置保存失败，请稍后重试")); } finally { saving.value = false; }
}
onMounted(load);
</script>

<template>
  <section class="page-shell" v-loading="loading">
    <PageHeader title="系统设置" description="管理库存预警和收款配置；旧版结算、奖励及代理规则仅供审计。" />
    <el-form label-position="top" class="settings-layout" :disabled="saving">
      <div>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>运营设置</h2><span>统一作用于 Dashboard 与商品库存预警筛选</span></div></template><el-form-item label="库存预警阈值"><el-input-number v-model="form.lowStockThreshold" :min="0" :max="100000" :precision="0" controls-position="right" style="width:260px" /><div class="upload-tip">库存不高于该数值时视为库存预警。</div></el-form-item></el-card>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>第三方收款配置</h2><span>TEST 订单仅模拟付款，不展示真实收款码</span></div></template><el-form-item label="付款二维码"><div class="payment-qr"><img v-if="paymentQrPreview" :src="paymentQrPreview" alt="付款二维码预览" /><div v-else class="payment-qr__empty">暂未上传付款二维码</div><el-upload :show-file-list="false" :http-request="uploadQr" accept="image/jpeg,image/png"><el-button :disabled="!loaded || saving" :loading="paymentQrUploading">上传二维码</el-button></el-upload><el-button v-if="form.paymentQrImage" :disabled="saving || paymentQrUploading" link type="danger" @click="form.paymentQrImage=''; paymentQrPreview=''">移除</el-button></div><div class="upload-tip">支持 JPG、PNG，文件不超过 5MB。TEST 模拟付款不依赖此二维码。</div></el-form-item><el-form-item label="付款说明"><el-input v-model="form.paymentInstructions" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="例如：请按订单号和应付金额完成第三方付款" /></el-form-item></el-card>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>历史结算申请设置</h2><span>只读，不控制 V3 提现</span></div></template><el-form-item label="历史开关"><el-switch v-model="form.withdrawEnabled" disabled active-text="开启" inactive-text="关闭" /></el-form-item><el-form-item label="历史最低申请金额（元）"><el-input v-model="form.withdrawMinimumYuan" disabled style="width:260px" /></el-form-item><el-form-item label="历史单笔最高申请金额（元）"><el-input v-model="form.withdrawMaximumYuan" disabled style="width:260px" /></el-form-item><div class="upload-tip">V3 正式结算和提现尚未开放，历史设置不代表可提现余额。</div></el-card>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>历史 V2.1 奖励规则</h2><span>只读，不适用于 V3 订单</span></div></template><el-form-item label="历史生效时间（Asia/Shanghai）"><el-input v-model="form.rewardV21EffectiveAt" disabled style="width:360px" /></el-form-item><div class="upload-tip">保留旧规则用于历史审计；V3 奖励按 REV2 执行。</div></el-card>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>历史代理规则</h2><span>仅供审计，不适用于 V3</span></div></template><template v-if="agentRules"><el-descriptions :column="1" border><el-descriptions-item label="区代">{{ agentRules.memberToDistrict.directValidOrderCount }} 个不同的有效直属成员，或团队业绩 ¥{{ (agentRules.memberToDistrict.cumulativeTeamPerformanceFen / 100).toLocaleString() }}</el-descriptions-item><el-descriptions-item label="市代">累计团队业绩 ¥{{ (agentRules.districtToCity.cumulativeTeamPerformanceFen / 100).toLocaleString() }}</el-descriptions-item><el-descriptions-item label="省代">{{ agentRules.cityToProvince.directCityAgentCount }} 名直属市代及以上</el-descriptions-item><el-descriptions-item label="季度结算">区代 ¥{{ (agentRules.quarterlySettlement.districtTeamPerformanceFen / 100).toLocaleString() }}；市代 ¥{{ (agentRules.quarterlySettlement.cityTeamPerformanceFen / 100).toLocaleString() }}；省代 ¥{{ (agentRules.quarterlySettlement.provinceTeamPerformanceFen / 100).toLocaleString() }}</el-descriptions-item></el-descriptions><div class="upload-tip">以上为旧系统规则，V3 晋级须同时满足 REV2 人数或市场条件与终身业绩条件。</div></template></el-card>
      </div>
      <div>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>安全信息</h2><span>只读</span></div></template><el-descriptions :column="1" border><el-descriptions-item label="PC后台管理员">{{ safety.pcAdminCount }} 人</el-descriptions-item><el-descriptions-item label="小程序管理员">{{ safety.miniProgramAdminCount }} 人</el-descriptions-item><el-descriptions-item label="当前运行环境">{{ safety.environment }}</el-descriptions-item></el-descriptions><div class="upload-tip">管理员名单本阶段不提供编辑入口，避免误操作导致后台锁定。</div></el-card>
        <el-card shadow="never" class="form-card settings-save-card"><el-alert v-if="settingsChanged" title="设置已被其他管理员修改，当前输入尚未保存。请加载最新设置并重新核对。" type="warning" :closable="false" show-icon /><el-button v-if="settingsChanged && loaded" :disabled="saving || paymentQrUploading" @click="reloadChangedSettings">加载最新设置</el-button><el-button v-if="!loaded && !loading" @click="load">重新加载设置</el-button><el-button type="primary" size="large" :loading="saving" :disabled="!loaded || loading || paymentQrUploading || settingsChanged" style="width:100%" @click="save">保存设置</el-button></el-card>
      </div>
    </el-form>
  </section>
</template>

<style scoped>
.payment-qr { align-items: center; display: flex; flex-wrap: wrap; gap: 12px; }
.payment-qr img, .payment-qr__empty { align-items: center; background: var(--ui-surface-muted); border: 1px solid var(--ui-border); border-radius: 8px; display: flex; height: 132px; justify-content: center; object-fit: contain; width: 132px; }
.payment-qr__empty { color: var(--ui-text-muted); font-size: 12px; padding: 12px; text-align: center; }
</style>
