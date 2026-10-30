<script setup>
import { onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import { getSettings, saveOperationalSettings } from "../services/settings";
import { uploadPaymentQr } from "../services/order";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { friendlyError } from "../utils/errors";

const loading = ref(true);
const saving = ref(false);
const safety = ref({ pcAdminCount: 0, miniProgramAdminCount: 0, environment: "当前云环境" });
const agentRules = ref(null);
const paymentQrPreview = ref("");
const paymentQrUploading = ref(false);
const form = reactive({ lowStockThreshold: 5, paymentQrImage: "", paymentInstructions: "", withdrawEnabled: false, withdrawMinimumYuan: "100.00", withdrawMaximumYuan: "", rewardV21EffectiveAt: "" });

function isExplicitShanghaiTimestamp(value) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?\+08:00$/.test(value)
    && !Number.isNaN(Date.parse(value));
}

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
  try { const settings = await getSettings(); const rules = settings.withdrawRules || {}; const payment = settings.thirdPartyPayment || {}; const rewardRules = settings.rewardRules || {}; Object.assign(form, { lowStockThreshold: settings.lowStockThreshold, paymentQrImage: payment.qrCodeImage || "", paymentInstructions: payment.instructions || "", withdrawEnabled: rules.enabled === true, withdrawMinimumYuan: ((Number(rules.minimumAmountFen) || 0) / 100).toFixed(2), withdrawMaximumYuan: Number(rules.maximumAmountFen) > 0 ? (Number(rules.maximumAmountFen) / 100).toFixed(2) : "", rewardV21EffectiveAt: rewardRules.v21EffectiveAt || "" }); await refreshPaymentQrPreview(); safety.value = { pcAdminCount: settings.pcAdminCount, miniProgramAdminCount: settings.miniProgramAdminCount, environment: settings.environment }; agentRules.value = settings.agentQualificationRules; } catch (error) { ElMessage.error(friendlyError(error, "系统设置加载失败，请稍后重试")); } finally { loading.value = false; }
}
async function save() {
  if (!Number.isInteger(Number(form.lowStockThreshold)) || Number(form.lowStockThreshold) < 0 || Number(form.lowStockThreshold) > 100000) return ElMessage.warning("库存预警阈值必须是0到100000之间的整数");
  const toFen = (value, allowBlank) => { const text = String(value || "").trim(); if (allowBlank && !text) return 0; if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(text)) return null; return Number(text.split(".")[0]) * 100 + Number((text.split(".")[1] || "").padEnd(2, "0")); };
  const minimumAmountFen = toFen(form.withdrawMinimumYuan, false); const maximumAmountFen = toFen(form.withdrawMaximumYuan, true);
  if (!minimumAmountFen || minimumAmountFen < 0 || maximumAmountFen === null || (maximumAmountFen > 0 && maximumAmountFen < minimumAmountFen)) return ElMessage.warning("请填写正确的结算申请金额范围");
  const rewardV21EffectiveAt = form.rewardV21EffectiveAt.trim();
  if (rewardV21EffectiveAt && !isExplicitShanghaiTimestamp(rewardV21EffectiveAt)) return ElMessage.warning("请填写带 +08:00 时区的 V2.1 生效时间");
  saving.value = true;
  try { const settings = await saveOperationalSettings({ lowStockThreshold: Number(form.lowStockThreshold), thirdPartyPayment: { qrCodeImage: form.paymentQrImage, instructions: form.paymentInstructions.trim() }, withdrawRules: { enabled: form.withdrawEnabled, minimumAmountFen, maximumAmountFen }, rewardRules: { v21EffectiveAt: rewardV21EffectiveAt } }); const rules = settings.withdrawRules || {}; const payment = settings.thirdPartyPayment || {}; const rewardRules = settings.rewardRules || {}; Object.assign(form, { lowStockThreshold: settings.lowStockThreshold, paymentQrImage: payment.qrCodeImage || "", paymentInstructions: payment.instructions || "", withdrawEnabled: rules.enabled === true, withdrawMinimumYuan: ((Number(rules.minimumAmountFen) || 0) / 100).toFixed(2), withdrawMaximumYuan: Number(rules.maximumAmountFen) > 0 ? (Number(rules.maximumAmountFen) / 100).toFixed(2) : "", rewardV21EffectiveAt: rewardRules.v21EffectiveAt || "" }); await refreshPaymentQrPreview(); safety.value = { pcAdminCount: settings.pcAdminCount, miniProgramAdminCount: settings.miniProgramAdminCount, environment: settings.environment }; ElMessage.success("设置已保存"); } catch (error) { ElMessage.error(friendlyError(error, "设置保存失败，请稍后重试")); } finally { saving.value = false; }
}
onMounted(load);
</script>

<template>
  <section class="page-shell" v-loading="loading">
    <PageHeader title="系统设置" description="管理运营阈值和正式业务配置。管理员名单仅在此处只读展示。" />
    <el-form label-position="top" class="settings-layout">
      <div>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>运营设置</h2><span>统一作用于 Dashboard 与商品库存预警筛选</span></div></template><el-form-item label="库存预警阈值"><el-input-number v-model="form.lowStockThreshold" :min="0" :max="100000" :precision="0" controls-position="right" style="width:260px" /><div class="upload-tip">库存不高于该数值时视为库存预警。</div></el-form-item></el-card>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>第三方付款收银台</h2><span>用户提交付款申报前展示的二维码</span></div></template><el-form-item label="付款二维码"><div class="payment-qr"><img v-if="paymentQrPreview" :src="paymentQrPreview" alt="付款二维码预览" /><div v-else class="payment-qr__empty">暂未上传付款二维码</div><el-upload :show-file-list="false" :http-request="uploadQr" accept="image/jpeg,image/png"><el-button :loading="paymentQrUploading">上传二维码</el-button></el-upload><el-button v-if="form.paymentQrImage" link type="danger" @click="form.paymentQrImage=''; paymentQrPreview=''">移除</el-button></div><div class="upload-tip">支持 JPG、PNG，文件不超过 5MB。未配置时用户不能提交付款申报。</div></el-form-item><el-form-item label="付款说明"><el-input v-model="form.paymentInstructions" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="例如：请按订单号和应付金额完成第三方付款" /></el-form-item></el-card>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>结算申请设置</h2><span>控制用户端奖励结算申请规则</span></div></template><el-form-item label="开放结算申请"><el-switch v-model="form.withdrawEnabled" active-text="开启" inactive-text="关闭" /></el-form-item><el-form-item label="最低申请金额（元）"><el-input v-model="form.withdrawMinimumYuan" inputmode="decimal" style="width:260px" /></el-form-item><el-form-item label="单笔最高申请金额（元）"><el-input v-model="form.withdrawMaximumYuan" inputmode="decimal" placeholder="留空表示不限制" style="width:260px" /></el-form-item><div class="upload-tip">规则由服务端在申请时强制校验。关闭后，用户无法提交新的结算申请。</div></el-card>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>V2.1 奖励规则切换</h2><span>只影响首次完成时间在此时刻之后的订单</span></div></template><el-form-item label="V2.1 生效时间（Asia/Shanghai）"><el-input v-model="form.rewardV21EffectiveAt" placeholder="例如：2026-08-26T00:00:00+08:00" style="width:360px" /></el-form-item><div class="upload-tip">生效前已完成订单继续按历史地理区域奖审计；生效后订单使用团队伞下固定奖。已冻结版本的订单不会随设置变化。</div></el-card>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>代理规则</h2><span>当前只读</span></div></template><template v-if="agentRules"><el-descriptions :column="1" border><el-descriptions-item label="区代">{{ agentRules.memberToDistrict.directValidOrderCount }} 个不同的有效直属成员，或团队业绩 ¥{{ (agentRules.memberToDistrict.cumulativeTeamPerformanceFen / 100).toLocaleString() }}</el-descriptions-item><el-descriptions-item label="市代">累计团队业绩 ¥{{ (agentRules.districtToCity.cumulativeTeamPerformanceFen / 100).toLocaleString() }}</el-descriptions-item><el-descriptions-item label="省代">{{ agentRules.cityToProvince.directCityAgentCount }} 名直属市代及以上</el-descriptions-item><el-descriptions-item label="季度结算">区代 ¥{{ (agentRules.quarterlySettlement.districtTeamPerformanceFen / 100).toLocaleString() }}；市代 ¥{{ (agentRules.quarterlySettlement.cityTeamPerformanceFen / 100).toLocaleString() }}；省代 ¥{{ (agentRules.quarterlySettlement.provinceTeamPerformanceFen / 100).toLocaleString() }}</el-descriptions-item></el-descriptions><div class="upload-tip">PACKAGE / SINGLE / SPECIAL 仅在已完成且符合晋级条件时计入；同一直属成员只计一人。</div></template></el-card>
      </div>
      <div>
        <el-card shadow="never" class="form-card"><template #header><div class="section-title"><h2>安全信息</h2><span>只读</span></div></template><el-descriptions :column="1" border><el-descriptions-item label="PC后台管理员">{{ safety.pcAdminCount }} 人</el-descriptions-item><el-descriptions-item label="小程序管理员">{{ safety.miniProgramAdminCount }} 人</el-descriptions-item><el-descriptions-item label="当前运行环境">{{ safety.environment }}</el-descriptions-item></el-descriptions><div class="upload-tip">管理员名单本阶段不提供编辑入口，避免误操作导致后台锁定。</div></el-card>
        <el-card shadow="never" class="form-card settings-save-card"><el-button type="primary" size="large" :loading="saving" style="width:100%" @click="save">保存设置</el-button></el-card>
      </div>
    </el-form>
  </section>
</template>

<style scoped>
.payment-qr { align-items: center; display: flex; flex-wrap: wrap; gap: 12px; }
.payment-qr img, .payment-qr__empty { align-items: center; background: var(--ui-surface-muted); border: 1px solid var(--ui-border); border-radius: 8px; display: flex; height: 132px; justify-content: center; object-fit: contain; width: 132px; }
.payment-qr__empty { color: var(--ui-text-muted); font-size: 12px; padding: 12px; text-align: center; }
</style>
