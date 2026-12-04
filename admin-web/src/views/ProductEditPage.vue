<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import { Picture } from "@element-plus/icons-vue";
import PageHeader from "../components/PageHeader.vue";
import { createProduct, getProduct, updateProduct, updateProductImages, uploadProductImage } from "../services/product";
import { listCategories } from "../services/category";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { fenToYuan, yuanToFen } from "../utils/money";
import { friendlyError } from "../utils/errors";
import { getProductTypeLabel } from "../utils/status";

const route = useRoute();
const router = useRouter();
const id = String(route.params.id || "");
const loading = ref(Boolean(id));
const saving = ref(false);
const ready = ref(false);
const dirty = ref(false);
const originalStock = ref(null);
const originalPackageItems = ref(null);
const originalPackageCode = ref("");
const imagesOnly = ref(false);
let originalImages = null;
const customEligibilityConfirmed = ref(false);
const categories = ref([]);
const coverPreview = ref("");
const mainPreview = ref("");
const imagePreviews = ref([]);
const uploadingCover = ref(false);
const uploadingMain = ref(false);
const uploadingDetail = ref(false);

const form = reactive({
  name: "", subtitle: "", categoryId: "", priceYuan: "", originalPriceYuan: "", stock: 0, sort: 0,
  coverImage: "", mainImage: "", images: [], tagsText: "", description: "", recommended: false, enabled: true,
  productType: "PACKAGE", saleMode: "plan", packageUnit: "组", packageQuantity: 1, minPackageBuy: 1,
  maxPackageBuy: 0, packageCode: "", packageItems: [{ name: "", quantity: 1 }],
  rewardConfig: { directEligible: true, rewardBaseYuan: "", cityEligible: false, cityRegionRewardYuan: "0", provinceEligible: false, provinceRegionRewardYuan: "0" },
  performanceConfig: { teamPerformanceEligible: true, agentUpgradeEligible: true, directRecruitEligible: false }
});

const isPackage = computed(() => form.productType === "PACKAGE");
const fixedPackageCode = computed(() => Boolean(id) && ["PRINCIPAL", "PARTNER", "MASK"].includes(originalPackageCode.value));
const isSpecial = computed(() => !isPackage.value && form.saleMode === "package");
const cashRewardLocked = computed(() => !isPackage.value);
const officialPackage = computed(() => isPackage.value && ["PRINCIPAL", "PARTNER", "MASK"].includes(String(form.packageCode || "").trim().toUpperCase()));
const totalBoxes = computed(() => form.packageItems.reduce((total, item) => total + (Number.isInteger(Number(item.quantity)) ? Number(item.quantity) : 0), 0));
watch(() => String(form.packageCode || "").trim().toUpperCase(), (code) => {
  if (code === "MASK") form.performanceConfig.directRecruitEligible = false;
  else if (code === "PRINCIPAL" || code === "PARTNER") form.performanceConfig.directRecruitEligible = true;
});
watch(() => [form.packageCode, form.rewardConfig.directEligible, form.performanceConfig.teamPerformanceEligible,
  form.performanceConfig.agentUpgradeEligible, form.performanceConfig.directRecruitEligible], () => { customEligibilityConfirmed.value = false; }, { flush: "sync" });

function cloneItems(items) { return Array.isArray(items) && items.length ? items.map((item) => ({ name: String(item.name || ""), quantity: Number(item.quantity) || 1 })) : [{ name: "", quantity: 1 }]; }
function rewardFlag(config, key, fallback) { return config[key] === undefined ? fallback : config[key] === true; }

function imageValues() {
  return { coverImage: form.coverImage, mainImage: form.mainImage, detailImages: [...form.images] };
}

function assignProduct(product) {
  const source = product || {};
  originalPackageCode.value = String(source.packageCode || "").trim().toUpperCase();
  const productType = String(source.productType || "").toUpperCase() === "PACKAGE" ? "PACKAGE" : "SINGLE";
  const saleMode = String(source.saleMode || "").toLowerCase() === "package" ? "package" : (productType === "PACKAGE" ? "plan" : "normal");
  const reward = source.rewardConfig || {};
  const performance = source.performanceConfig || {};
  const packageDefault = productType === "PACKAGE";
  const teamPerformanceEligible = performance.teamPerformanceEligible === undefined
    ? (packageDefault ? reward.performanceEligible !== false : true)
    : performance.teamPerformanceEligible === true;
  Object.assign(form, {
    name: source.name || "", subtitle: source.subtitle || "", categoryId: source.categoryId || "",
    priceYuan: fenToYuan(saleMode === "package" ? (source.packagePriceFen || source.priceFen) : source.priceFen),
    originalPriceYuan: source.originalPriceFen ? fenToYuan(source.originalPriceFen) : "", stock: Number(source.stock) || 0,
    sort: Number(source.sort) || 0, coverImage: source.coverImage || "", mainImage: source.mainImage || "", images: [...(source.detailImages || source.images || [])],
    tagsText: (source.tags || []).join(","), description: source.description || "", recommended: source.recommended === true,
    enabled: source.enabled !== false, productType, saleMode, packageUnit: source.packageUnit || "组",
    packageQuantity: Number(source.packageQuantity) || 1, minPackageBuy: Number(source.minPackageBuy) || 1,
    maxPackageBuy: Number(source.maxPackageBuy) || 0, packageCode: source.packageCode || "", packageItems: cloneItems(source.packageItems),
    rewardConfig: {
      directEligible: rewardFlag(reward, "directEligible", reward.directCycleEligible === true || packageDefault),
      rewardBaseYuan: reward.rewardBaseFen === undefined ? (packageDefault ? fenToYuan(source.priceFen) : "") : fenToYuan(reward.rewardBaseFen),
      cityEligible: rewardFlag(reward, "cityEligible", Number(reward.cityRegionRewardFen) > 0 || packageDefault),
      cityRegionRewardYuan: fenToYuan(reward.cityRegionRewardFen || 0),
      provinceEligible: rewardFlag(reward, "provinceEligible", Number(reward.provinceRegionRewardFen) > 0 || packageDefault),
      provinceRegionRewardYuan: fenToYuan(reward.provinceRegionRewardFen || 0)
    },
    performanceConfig: {
      teamPerformanceEligible,
      directRecruitEligible: ["PRINCIPAL", "PARTNER"].includes(source.packageCode) || (source.packageCode !== "MASK" && performance.directRecruitEligible === true),
      agentUpgradeEligible: performance.agentUpgradeEligible === undefined ? teamPerformanceEligible : performance.agentUpgradeEligible === true
    }
  });
  if (!packageDefault) applySpecialDefaults();
}

function applyPackageDefaults() {
  Object.assign(form.rewardConfig, {
    directEligible: true, rewardBaseYuan: form.rewardConfig.rewardBaseYuan || form.priceYuan,
    cityEligible: true, provinceEligible: true
  });
  Object.assign(form.performanceConfig, { teamPerformanceEligible: true, agentUpgradeEligible: true });
}
function applySpecialDefaults() {
  Object.assign(form.rewardConfig, { directEligible: false, rewardBaseYuan: "0", cityEligible: false, cityRegionRewardYuan: "0", provinceEligible: false, provinceRegionRewardYuan: "0" });
  Object.assign(form.performanceConfig, { teamPerformanceEligible: true, agentUpgradeEligible: true });
}
function changeProductType(value) {
  if (value === "PACKAGE") { form.saleMode = "plan"; applyPackageDefaults(); }
  else { if (form.saleMode === "plan") form.saleMode = "normal"; applySpecialDefaults(); }
}
function changeSaleMode(value) { if (value === "package") applySpecialDefaults(); }

const MAX_PRODUCT_IMAGE_MB = 4;

function validateFile(file) {
  if (!file || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("仅支持 JPG、PNG、WEBP 图片");
  if (file.size > MAX_PRODUCT_IMAGE_MB * 1024 * 1024) {
    throw Object.assign(new Error("图片超过上传上限"), { code: "IMAGE_TOO_LARGE" });
  }
}
function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer); const chunkSize = 0x8000; let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  return window.btoa(binary);
}
function uploadErrorMessage(error) {
  const code = String(error && error.code || ""); const message = String(error && error.message || "");
  if (code === "INVALID_IMAGE_TYPE" || /JPG|PNG|WEBP/.test(message)) return "图片上传失败：仅支持 JPG、PNG、WEBP 格式。";
  if (code === "IMAGE_TOO_LARGE" || code === "RequestTooLarge" || /RequestTooLarge/.test(message)) {
    return `请将图片压缩到 ${MAX_PRODUCT_IMAGE_MB} MB 以内后重新上传。`;
  }
  return "图片上传失败，请检查网络后重新上传。";
}
async function upload(file) {
  if (!ready.value || loading.value) throw new Error("商品资料尚未加载完成，请刷新页面后重试");
  validateFile(file);
  const result = await uploadProductImage(arrayBufferToBase64(await file.arrayBuffer()), file.type);
  if (!result?.fileID) throw new Error("上传未返回图片地址");
  return result.fileID;
}
async function uploadCover(option) {
  if (saving.value || uploadingCover.value) { option.onError(new Error("图片上传或保存进行中")); return; }
  uploadingCover.value = true;
  try {
    const fileID = await upload(option.file.raw || option.file);
    form.coverImage = fileID;
    coverPreview.value = "";
    void productImagePreview(fileID).then((url) => {
      if (form.coverImage === fileID) coverPreview.value = url;
    });
    option.onSuccess({}); ElMessage.success("封面图上传成功");
  } catch (error) {
    console.error("[product-edit] cover upload failed", error);
    option.onError(error); ElMessage.error(uploadErrorMessage(error));
  } finally { uploadingCover.value = false; }
}
async function uploadMain(option) {
  if (saving.value || uploadingMain.value) { option.onError(new Error("图片上传或保存进行中")); return; }
  uploadingMain.value = true;
  try {
    const fileID = await upload(option.file.raw || option.file);
    form.mainImage = fileID;
    mainPreview.value = "";
    void productImagePreview(fileID).then((url) => {
      if (form.mainImage === fileID) mainPreview.value = url;
    });
    option.onSuccess({}); ElMessage.success("套餐首页图上传成功");
  } catch (error) {
    console.error("[product-edit] package main image upload failed", error);
    option.onError(error); ElMessage.error(uploadErrorMessage(error));
  } finally { uploadingMain.value = false; }
}
async function uploadDetail(option) {
  if (saving.value || uploadingDetail.value) { option.onError(new Error("图片上传或保存进行中")); return; }
  uploadingDetail.value = true;
  try {
    const fileID = await upload(option.file.raw || option.file);
    form.images.push(fileID);
    imagePreviews.value.push("");
    void productImagePreview(fileID).then((url) => {
      const index = form.images.lastIndexOf(fileID);
      if (index >= 0) imagePreviews.value[index] = url;
    });
    option.onSuccess({}); ElMessage.success("详情图上传成功");
  } catch (error) {
    console.error("[product-edit] detail upload failed", error);
    option.onError(error); ElMessage.error(uploadErrorMessage(error));
  } finally { uploadingDetail.value = false; }
}
async function productImagePreview(fileID) {
  if (!fileID) return "";
  let timer;
  try {
    return await Promise.race([resolveCloudFileUrl(fileID), new Promise((resolve) => { timer = setTimeout(() => resolve(""), 12000); })]);
  } catch (_) { return ""; }
  finally { clearTimeout(timer); }
}
async function loadPreviews() {
  const [cover, main, images] = await Promise.all([
    productImagePreview(form.coverImage), productImagePreview(form.mainImage), Promise.all(form.images.map(productImagePreview))
  ]);
  coverPreview.value = cover; mainPreview.value = main; imagePreviews.value = images;
}
function removeImage(index) { form.images.splice(index, 1); imagePreviews.value.splice(index, 1); }
function addPackageItem() { form.packageItems.push({ name: "", quantity: 1 }); }
function removePackageItem(index) { if (form.packageItems.length > 1) form.packageItems.splice(index, 1); }

function validateForm() {
  const saleMode = isPackage.value ? "plan" : (isSpecial.value ? "package" : "normal");
  const priceFen = yuanToFen(form.priceYuan); const originalPriceFen = form.originalPriceYuan ? yuanToFen(form.originalPriceYuan) : 0;
  if (!form.name.trim()) return { message: "请填写商品名称" };
  if (!isPackage.value && !form.categoryId) return { message: "请选择商品分类" };
  if (priceFen === null || originalPriceFen === null) return { message: "请填写正确的价格，最多保留两位小数" };
  if (!Number.isSafeInteger(priceFen) || (form.enabled && priceFen <= 0)) return { message: "上架套餐的售价必须大于零，且不能超出可计算范围" };
  if (!Number.isInteger(Number(form.stock)) || Number(form.stock) < 0) return { message: "库存必须为 0 或正整数" };
  if (!Number.isInteger(Number(form.sort))) return { message: "排序必须为整数" };
  if (isPackage.value) {
    const code = form.packageCode.trim().toUpperCase();
    if (!/^[A-Z0-9_-]+$/.test(code)) return { message: "请填写有效的套餐编码" };
    if (form.packageItems.some((item) => !item.name.trim() || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1)) return { message: "请完整填写套餐组成" };
    const fixedPrices = { PRINCIPAL: 995000, PARTNER: 1990000, MASK: 45000 };
    if (Object.prototype.hasOwnProperty.call(fixedPrices, code)) {
      if (priceFen !== fixedPrices[code]) return { message: `固定套餐价格应为 ${fenToYuan(fixedPrices[code])} 元` };
      if (code === "MASK" && (form.packageItems.length !== 1 || Number(form.packageItems[0].quantity) !== 10)) return { message: "面膜套餐每组须为10盒" };
      if (!form.rewardConfig.directEligible || !form.performanceConfig.teamPerformanceEligible || !form.performanceConfig.agentUpgradeEligible) {
        return { message: "固定套餐须开启直属奖励、团队业绩和代理晋级资格" };
      }
    } else if (!customEligibilityConfirmed.value) {
      return { message: "请核对并确认自定义套餐的四项业务资格" };
    }
  }
  if (saleMode === "package") {
    if (!String(form.packageUnit || "").trim() || !Number.isInteger(Number(form.packageQuantity)) || Number(form.packageQuantity) < 1) return { message: "请完整填写组合规格" };
    if (!Number.isInteger(Number(form.minPackageBuy)) || Number(form.minPackageBuy) < 1 || !Number.isInteger(Number(form.maxPackageBuy)) || Number(form.maxPackageBuy) < 0) return { message: "请填写正确的购买组数" };
    if (Number(form.maxPackageBuy) && Number(form.maxPackageBuy) < Number(form.minPackageBuy)) return { message: "最大购买组数不能小于最低购买组数" };
  }
  const rewardBaseFen = yuanToFen(form.rewardConfig.rewardBaseYuan || "0");
  const cityRegionRewardFen = yuanToFen(form.rewardConfig.cityRegionRewardYuan || "0");
  const provinceRegionRewardFen = yuanToFen(form.rewardConfig.provinceRegionRewardYuan || "0");
  if ([rewardBaseFen, cityRegionRewardFen, provinceRegionRewardFen].some((value) => value === null)) return { message: "请填写正确的奖励金额" };
  return { saleMode, priceFen, originalPriceFen, rewardBaseFen, cityRegionRewardFen, provinceRegionRewardFen };
}
async function save() {
  if (saving.value) return;
  if (!ready.value || loading.value) return ElMessage.warning("商品资料尚未加载完成，请刷新页面后重试");
  if (uploadingCover.value || uploadingMain.value || uploadingDetail.value) return ElMessage.warning("图片正在上传，请完成后再保存");
  if (imagesOnly.value) return saveImages();
  const result = validateForm(); if (result.message) return ElMessage.warning(result.message);
  saving.value = true;
  const groupSale = result.saleMode === "package";
  const product = {
    name: form.name.trim(), subtitle: form.subtitle.trim(), categoryId: isPackage.value ? "" : form.categoryId,
    priceFen: result.priceFen, originalPriceFen: result.originalPriceFen, stock: Number(form.stock), sort: Number(form.sort),
    coverImage: form.coverImage, mainImage: isPackage.value ? form.mainImage : "", detailImages: form.images, tags: form.tagsText.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
    description: form.description.trim(), recommended: form.recommended, enabled: form.enabled, productType: form.productType,
    saleMode: result.saleMode, packageUnit: groupSale ? form.packageUnit.trim() : "", packageQuantity: groupSale ? Number(form.packageQuantity) : 0,
    packagePriceFen: groupSale ? result.priceFen : 0, minPackageBuy: groupSale ? Number(form.minPackageBuy) : 1,
    maxPackageBuy: groupSale ? Number(form.maxPackageBuy) : 0, packageCode: isPackage.value ? form.packageCode.trim().toUpperCase() : "",
    packageItems: isPackage.value ? form.packageItems.map((item) => ({ name: item.name.trim(), quantity: Number(item.quantity) })) : [],
    rewardConfig: {
      directEligible: form.rewardConfig.directEligible,
      rewardBaseFen: form.rewardConfig.directEligible && !result.rewardBaseFen ? result.priceFen : result.rewardBaseFen,
      cityEligible: form.rewardConfig.cityEligible, cityRegionRewardFen: result.cityRegionRewardFen, cityUmbrellaRewardFen: result.cityRegionRewardFen,
      provinceEligible: form.rewardConfig.provinceEligible, provinceRegionRewardFen: result.provinceRegionRewardFen, provinceUmbrellaRewardFen: result.provinceRegionRewardFen
    },
    performanceConfig: { teamPerformanceEligible: form.performanceConfig.teamPerformanceEligible, agentUpgradeEligible: form.performanceConfig.agentUpgradeEligible, directRecruitEligible: form.performanceConfig.directRecruitEligible }
  };
  try {
    if (id) await updateProduct(id, product, originalStock.value, isPackage.value ? originalPackageItems.value : undefined); else await createProduct(product);
    dirty.value = false; ElMessage.success(id ? "商品已保存" : "商品已创建");
    router.push({ path: "/products", query: route.query });
  } catch (error) {
    console.error("[product-edit] save failed", error);
    if (!error?.functionName || error.code === "INTERNAL_ERROR") {
      ElMessage.warning("保存结果尚未确定，请返回商品列表核对后再操作。");
    } else ElMessage.error(friendlyError(error, "保存失败，请稍后重试"));
  }
  finally { saving.value = false; }
}
async function saveImages() {
  saving.value = true;
  try {
    await updateProductImages(id, imageValues(), originalImages);
    dirty.value = false;
    ElMessage.success("商品图片已保存");
    router.push({ path: "/products", query: route.query });
  } catch (error) {
    ElMessage.error(friendlyError(error, "图片保存失败，请重新加载后核对"));
  } finally {
    saving.value = false;
  }
}
async function leavePage() {
  if (saving.value || uploadingCover.value || uploadingMain.value || uploadingDetail.value) { ElMessage.warning("正在保存或上传，请稍候"); return false; }
  if (!dirty.value) return true;
  try { await ElMessageBox.confirm("当前修改尚未保存，确定离开吗？", "提示", { type: "warning", confirmButtonText: "离开", cancelButtonText: "继续编辑" }); return true; }
  catch { return false; }
}
function handleBeforeUnload(event) { if (dirty.value || saving.value || uploadingCover.value || uploadingMain.value || uploadingDetail.value) { event.preventDefault(); event.returnValue = ""; } }
watch(form, () => { if (ready.value) dirty.value = true; }, { deep: true });
onBeforeRouteLeave(() => leavePage());
async function loadProduct() {
  ready.value = false;
  loading.value = true;
  let timer;
  try {
    const [categoryResult, product] = await Promise.race([
      Promise.all([listCategories({ page: 1, pageSize: 100 }), id ? getProduct(id) : Promise.resolve(null)]),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("商品资料加载超时，请重试")), 12000); })
    ]);
    categories.value = categoryResult.list || [];
    if (product) {
      imagesOnly.value = product.imagesOnly === true;
      originalStock.value = product.stock;
      originalPackageItems.value = product.packageItems;
      assignProduct(product);
      originalImages = imageValues();
    }
    await loadPreviews(); await nextTick(); ready.value = true; dirty.value = false;
  } catch (error) { console.error("[product-edit] load failed", error); ElMessage.error(friendlyError(error, "商品信息加载失败，请稍后重试")); }
  finally { clearTimeout(timer); loading.value = false; }
}
onMounted(() => { window.addEventListener("beforeunload", handleBeforeUnload); return loadProduct(); });
onBeforeUnmount(() => window.removeEventListener("beforeunload", handleBeforeUnload));
</script>

<template>
  <section class="page-shell product-editor" v-loading="loading || saving">
    <PageHeader :title="imagesOnly ? '维护商品图片' : id ? '编辑商品' : '新增商品'" :description="imagesOnly ? form.name : '商品资料、销售方式与业务资格均在此统一维护。'">
      <template #actions><el-button @click="router.push({ path: '/products', query: route.query })">返回商品列表</el-button><el-button type="primary" :loading="saving" @click="save">{{ imagesOnly ? "保存图片" : "保存商品" }}</el-button></template>
    </PageHeader>
    <el-alert v-if="!loading && !ready" title="商品资料加载失败，请重试。" type="error" :closable="false" show-icon><el-button link @click="loadProduct">重试加载</el-button></el-alert>
    <el-alert v-if="!imagesOnly" title="三个已确认套餐须保持 REV2 价格和资格：主理人 ¥9950、合伙人 ¥19900、面膜 ¥450；新增套餐尚未接入完整结算流程。" type="warning" :closable="false" show-icon />
    <el-form v-if="ready" :model="form" label-position="top" class="editor-layout" @submit.prevent="save">
      <main class="editor-main">
        <el-card class="editor-card" shadow="never">
          <template #header><div class="editor-card__heading"><div><span>PRODUCT</span><h2>基础信息</h2></div><p>填写商品的基础展示和销售信息。</p></div></template>
          <div class="base-grid">
            <el-form-item label="商品图片" class="cover-field"><div class="cover-uploader"><img v-if="coverPreview" :src="coverPreview" alt="商品封面预览" @error="coverPreview = ''"><div v-else class="cover-placeholder"><el-icon><Picture /></el-icon><span>商品封面</span></div><div class="cover-actions"><el-upload :show-file-list="false" :http-request="uploadCover" accept="image/jpeg,image/png,image/webp"><el-button :loading="uploadingCover">上传图片</el-button></el-upload><el-button v-if="form.coverImage" link type="danger" @click="form.coverImage = ''; coverPreview = ''">移除</el-button></div></div><div class="field-hint">支持 JPG、PNG、WEBP，单张不超过 {{ MAX_PRODUCT_IMAGE_MB }} MB。</div></el-form-item>
            <div v-if="!imagesOnly" class="base-fields"><el-row :gutter="16"><el-col :span="24"><el-form-item label="商品名称 *"><el-input v-model="form.name" maxlength="100" show-word-limit placeholder="请输入商品名称" /></el-form-item></el-col><el-col :xs="24" :sm="12"><el-form-item label="商品类型 *"><el-radio-group v-model="form.productType" @change="changeProductType"><el-radio value="PACKAGE">{{ getProductTypeLabel('PACKAGE') }}</el-radio><el-radio value="SINGLE" disabled>{{ getProductTypeLabel('SINGLE') }}</el-radio></el-radio-group></el-form-item></el-col><el-col v-if="!isPackage" :xs="24" :sm="12"><el-form-item label="商品分类 *"><el-select v-model="form.categoryId" style="width:100%" placeholder="请选择分类"><el-option v-for="item in categories" :key="item._id" :label="item.name" :value="item._id" /></el-select></el-form-item></el-col><el-col v-else :xs="24" :sm="12"><el-form-item label="套餐编码 *"><el-input v-model="form.packageCode" :disabled="fixedPackageCode" placeholder="例如：PRINCIPAL" /><div v-if="fixedPackageCode" class="field-hint">固定套餐编码不能修改。</div></el-form-item></el-col><el-col :xs="24" :sm="12"><el-form-item label="售价（元） *"><el-input v-model="form.priceYuan" placeholder="例如：9950"><template #suffix>元</template></el-input></el-form-item></el-col><el-col :xs="24" :sm="12"><el-form-item label="库存 *"><el-input-number v-model="form.stock" :min="0" :precision="0" controls-position="right" style="width:100%" /></el-form-item></el-col><el-col :span="24"><el-form-item label="一句话简介"><el-input v-model="form.subtitle" maxlength="120" show-word-limit placeholder="用于商品列表的简短介绍" /></el-form-item></el-col></el-row></div>
          </div>
        </el-card>

        <el-card v-if="isPackage" class="editor-card" shadow="never">
          <template #header><div class="editor-card__heading"><div><span>PLAN CONTENT</span><h2>套餐配置</h2></div><p>当前总计 {{ totalBoxes }} 盒。</p></div></template>
          <el-form-item label="套餐主图 / 首页展示图" class="package-main-image"><div class="cover-uploader"><img v-if="mainPreview" :src="mainPreview" alt="套餐首页展示图预览" @error="mainPreview = ''"><div v-else class="cover-placeholder"><el-icon><Picture /></el-icon><span>套餐首页展示图</span></div><div class="cover-actions"><el-upload :show-file-list="false" :http-request="uploadMain" accept="image/jpeg,image/png,image/webp"><el-button :loading="uploadingMain">上传首页图</el-button></el-upload><el-button v-if="form.mainImage" link type="danger" @click="form.mainImage = ''; mainPreview = ''">移除</el-button></div></div><div class="field-hint">首页优先使用商品封面；未设置封面时使用此图。建议上传完整套餐视觉图，支持 JPG、PNG、WEBP，单张不超过 {{ MAX_PRODUCT_IMAGE_MB }} MB。</div></el-form-item>
          <div v-if="!imagesOnly" class="package-list"><div v-for="(item, index) in form.packageItems" :key="index" class="package-row"><strong>{{ index + 1 }}</strong><el-input v-model="item.name" placeholder="产品名称" /><el-input-number v-model="item.quantity" :min="1" :precision="0" controls-position="right" /><span>盒</span><el-button link type="danger" :disabled="form.packageItems.length === 1" @click="removePackageItem(index)">删除</el-button></div></div><el-button v-if="!imagesOnly" @click="addPackageItem">添加产品</el-button>
        </el-card>

        <el-card class="editor-card" shadow="never">
          <template #header><div class="editor-card__heading"><div><span>CONTENT</span><h2>商品详情</h2></div><p>支持多图和商品说明，保存后用于前台详情展示。</p></div></template>
          <el-form-item label="详情图片"><div class="detail-upload-grid"><div v-for="(image, index) in form.images" :key="image" class="detail-image"><img v-if="imagePreviews[index]" :src="imagePreviews[index]" alt="详情图" @error="imagePreviews[index] = ''"><div v-else class="detail-image__placeholder">暂无预览</div><el-button class="detail-image__remove" circle type="danger" size="small" @click="removeImage(index)">×</el-button></div><el-upload v-if="form.images.length < 9" :show-file-list="false" :http-request="uploadDetail" accept="image/jpeg,image/png,image/webp"><button class="detail-add" type="button" :disabled="uploadingDetail"><el-icon><Picture /></el-icon><span>{{ uploadingDetail ? '上传中' : '添加详情图' }}</span></button></el-upload></div><div class="field-hint">最多上传 9 张，支持 JPG、PNG、WEBP，单张不超过 {{ MAX_PRODUCT_IMAGE_MB }} MB。</div></el-form-item><el-form-item v-if="!imagesOnly" label="商品描述"><el-input v-model="form.description" type="textarea" :rows="8" maxlength="5000" show-word-limit placeholder="请输入商品介绍、使用说明或购买须知" /></el-form-item><el-form-item v-if="!imagesOnly" label="商品标签"><el-input v-model="form.tagsText" placeholder="多个标签用逗号分隔，例如：补水,舒缓" /></el-form-item></el-card>
      </main>

      <aside v-if="!imagesOnly" class="editor-side">
        <el-card v-if="!isPackage" class="editor-card" shadow="never"><template #header><div class="editor-card__heading"><div><span>SALES MODE</span><h2>销售方式</h2></div></div></template><el-radio-group v-model="form.saleMode" @change="changeSaleMode"><el-radio value="normal">普通销售</el-radio><el-radio value="package">组合销售（特殊商品）</el-radio></el-radio-group><div v-if="isSpecial" class="special-sales"><el-alert title="售价和库存代表每组商品；组合商品默认只计业绩，不产生奖励。" type="info" :closable="false" show-icon /><el-row :gutter="12"><el-col :span="12"><el-form-item label="组合单位"><el-input v-model="form.packageUnit" /></el-form-item></el-col><el-col :span="12"><el-form-item label="每组数量"><el-input-number v-model="form.packageQuantity" :min="1" :precision="0" controls-position="right" style="width:100%" /></el-form-item></el-col><el-col :span="12"><el-form-item label="最低购买组数"><el-input-number v-model="form.minPackageBuy" :min="1" :precision="0" controls-position="right" style="width:100%" /></el-form-item></el-col><el-col :span="12"><el-form-item label="最大购买组数"><el-input-number v-model="form.maxPackageBuy" :min="0" :precision="0" controls-position="right" style="width:100%" /></el-form-item></el-col></el-row></div></el-card>

        <el-card class="editor-card" shadow="never"><template #header><div class="editor-card__heading"><div><span>BUSINESS RULES</span><h2>奖励资格配置</h2></div><p>V3 按已确认规则设计，正式结算尚未开放；旧固定伞下奖仅供历史参考。</p></div></template><el-alert v-if="cashRewardLocked" title="单品和特殊商品不参与任何现金推荐奖励，服务端会强制标准化为关闭。" type="info" :closable="false" style="margin-bottom:12px" /><el-alert v-if="officialPackage" title="固定套餐必须开启直属奖励、团队业绩和代理晋级资格；如旧配置未开启，请先开启后保存。" type="info" :closable="false" style="margin-bottom:12px" /><div class="rule-group"><h3>现金奖励资格</h3><div class="rule-item"><div><strong>直属推荐奖励</strong><span>合格订单按固定20%计算直属推荐奖，周三结算。</span></div><el-switch v-model="form.rewardConfig.directEligible" :disabled="cashRewardLocked || (officialPackage && form.rewardConfig.directEligible)" /></div><el-form-item label="历史奖励基数（V3 按实际成交额计算）"><el-input v-model="form.rewardConfig.rewardBaseYuan" disabled><template #suffix>元</template></el-input></el-form-item><div class="rule-item"><div><strong>市代伞下奖（历史）</strong><span>V3 不使用该固定奖励配置。</span></div><el-switch v-model="form.rewardConfig.cityEligible" disabled /></div><el-form-item label="市代伞下奖（元）"><el-input v-model="form.rewardConfig.cityRegionRewardYuan" disabled><template #suffix>元</template></el-input></el-form-item><div class="rule-item"><div><strong>省代伞下奖（历史）</strong><span>V3 不使用该固定奖励配置。</span></div><el-switch v-model="form.rewardConfig.provinceEligible" disabled /></div><el-form-item label="省代伞下奖（元）"><el-input v-model="form.rewardConfig.provinceRegionRewardYuan" disabled><template #suffix>元</template></el-input></el-form-item></div><el-divider /><div class="rule-group"><h3>业绩资格</h3><div class="rule-item"><div><strong>团队业绩</strong><span>开启后，订单计入团队业绩。</span></div><el-switch v-model="form.performanceConfig.teamPerformanceEligible" :disabled="officialPackage && form.performanceConfig.teamPerformanceEligible" /></div><div class="rule-item"><div><strong>代理晋级</strong><span>合格订单计入终身晋级累计业绩，等级按月初规则判断。</span></div><el-switch v-model="form.performanceConfig.agentUpgradeEligible" :disabled="officialPackage && form.performanceConfig.agentUpgradeEligible" /></div><div class="rule-item"><div><strong>晋级直推人数资格</strong><span>主理人、合伙人首次购买人员计数；面膜不计人数。</span></div><el-switch v-model="form.performanceConfig.directRecruitEligible" :disabled="['PRINCIPAL', 'PARTNER', 'MASK'].includes(form.packageCode.trim().toUpperCase())" /></div></div></el-card>

        <el-alert v-if="isPackage && !officialPackage" title="请逐项核对自定义套餐的直属奖励、团队业绩、晋级业绩和晋级直推人数资格。" type="warning" :closable="false" show-icon><el-checkbox v-model="customEligibilityConfirmed">我已核对四项资格</el-checkbox></el-alert>
        <el-card class="editor-card" shadow="never"><template #header><div class="editor-card__heading"><div><span>STATUS</span><h2>商品状态</h2></div></div></template><div class="rule-item"><div><strong>销售状态</strong><span>{{ form.enabled ? '商品已上架销售' : '商品已下架' }}</span></div><el-switch v-model="form.enabled" /></div><div class="rule-item"><div><strong>首页推荐</strong><span>{{ form.recommended ? '可用于首页推荐展示' : '不在首页推荐展示' }}</span></div><el-switch v-model="form.recommended" /></div><el-form-item label="排序"><el-input-number v-model="form.sort" :precision="0" controls-position="right" style="width:100%" /><div class="field-hint">数字越大，排序越靠前。</div></el-form-item></el-card>
        <div class="save-panel"><el-button type="primary" size="large" :loading="saving" @click="save">{{ imagesOnly ? "保存图片" : "保存商品" }}</el-button></div>
      </aside>
    </el-form>
  </section>
</template>

<style scoped>
.editor-layout{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:20px;align-items:start}.editor-main,.editor-side{display:grid;gap:20px}.editor-card{border:1px solid #e6ebe7;border-radius:12px}.editor-card__heading{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}.editor-card__heading span{display:block;color:#6d9387;font-size:11px;font-weight:700;letter-spacing:1.1px}.editor-card__heading h2{margin:4px 0 0;color:#26312d;font-size:18px}.editor-card__heading p{margin:7px 0 0;color:#84908b;font-size:13px;line-height:1.5;text-align:right}.base-grid{display:grid;grid-template-columns:188px minmax(0,1fr);gap:24px}.cover-uploader{display:grid;gap:10px}.cover-uploader>img,.cover-placeholder{width:168px;height:168px;border-radius:12px;object-fit:cover}.cover-placeholder{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8px;background:#f4f8f5;color:#769087}.cover-placeholder .el-icon{font-size:30px}.cover-actions{display:flex;align-items:center;gap:8px}.package-list{display:grid;gap:10px;margin-bottom:14px}.package-row{display:grid;grid-template-columns:28px minmax(0,1fr) 130px 20px 42px;align-items:center;gap:10px;padding:10px;border-radius:9px;background:#f7faf8}.package-row>strong{display:grid;width:24px;height:24px;place-items:center;border-radius:50%;background:#e1f1eb;color:#267460;font-size:12px}.detail-upload-grid{display:flex;flex-wrap:wrap;gap:12px}.detail-image,.detail-add{position:relative;width:112px;height:112px;border-radius:10px}.detail-image{overflow:hidden;background:#f4f7f5}.detail-image img{width:100%;height:100%;object-fit:cover}.detail-image__placeholder{display:grid;height:100%;place-items:center;color:#8b9691;font-size:12px}.detail-image__remove{position:absolute;top:5px;right:5px}.detail-add{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8px;border:1px dashed #8db9aa;background:#fafdfb;color:#397c6c;cursor:pointer}.detail-add .el-icon{font-size:24px}.field-hint{margin-top:6px;color:#89938e;font-size:12px;line-height:1.5}.special-sales{display:grid;gap:16px;margin-top:16px}.rule-group{display:grid;gap:12px}.rule-group h3{margin:0;color:#2f3a35;font-size:14px}.rule-item{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 0}.rule-item>div{display:grid;gap:4px}.rule-item strong{color:#33403a;font-size:14px}.rule-item span{color:#8a948f;font-size:12px;line-height:1.45}.save-panel{position:sticky;bottom:18px;padding:12px;border:1px solid #e3ebe6;border-radius:12px;background:rgba(255,255,255,.94);box-shadow:0 8px 24px rgba(31,65,52,.08);backdrop-filter:blur(8px)}.save-panel .el-button{width:100%}@media (max-width:1180px){.editor-layout{grid-template-columns:1fr}.editor-side{grid-template-columns:repeat(2,minmax(0,1fr))}.save-panel{position:static}.editor-side .editor-card:last-of-type{grid-column:span 2}}@media (max-width:760px){.editor-layout,.editor-side{grid-template-columns:1fr}.editor-side .editor-card:last-of-type{grid-column:auto}.base-grid{grid-template-columns:1fr}.cover-uploader>img,.cover-placeholder{width:100%;height:220px}.package-row{grid-template-columns:26px minmax(0,1fr) 92px 18px}.package-row .el-button{grid-column:2/span 3;justify-self:start}.editor-card__heading{display:block}.editor-card__heading p{text-align:left}.detail-image,.detail-add{width:96px;height:96px}}
.package-main-image{margin:0 0 20px}.package-main-image .cover-uploader{max-width:260px}.package-main-image .cover-uploader>img,.package-main-image .cover-placeholder{width:220px;height:150px;object-fit:contain;background:#f4f7f5}
</style>
