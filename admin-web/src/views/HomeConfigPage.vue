<script setup>
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { Picture, Promotion, Share, TrendCharts, Tickets, CircleCheck, Service, LocationInformation } from "@element-plus/icons-vue";
import PageHeader from "../components/PageHeader.vue";
import { listProducts } from "../services/product";
import { getHomeConfig, saveHomeConfig, uploadHomeHero } from "../services/home-config";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { adminEnvironment } from "../config/environment";

const formal = adminEnvironment.environmentName === "production";
const loading = ref(true);
const loaded = ref(false);
const configurationRevision = ref(null);
const saving = ref(false);
const heroUploading = ref(false);
const heroPreview = ref("");
const uploadError = ref("");
const packageOptions = ref([]);
const selectedPackageIds = ref([]);
let dragSource = null;

const form = reactive({
  enabled: true,
  hero: { bannerType: "image", image: "", title: "臻颜少女", subtitle: "美丽事业，从一份方案开始", buttonText: "查看方案" },
  brand: { slogan: "专注女性美丽管理", description: "打造专业美丽事业方案" },
  quickEntries: [], featuredPackages: [], brandServices: []
});

const entryMeta = {
  scheme: { title: "方案商城", subtitle: "浏览品牌合作方案", icon: Promotion },
  share: { title: "分享邀请", subtitle: "分享专属邀请入口", icon: Share },
  team: { title: "我的团队", subtitle: "查看团队与业绩", icon: TrendCharts },
  orders: { title: "我的订单", subtitle: "查看订单进度", icon: Tickets }
};
const serviceIcons = [CircleCheck, Service, LocationInformation];
const visibleQuickEntries = computed(() => form.quickEntries.filter((item) => item.enabled !== false));
const featuredPreviewPackages = computed(() => form.featuredPackages.map((item) => packageOptions.value.find((product) => product._id === item.productId)).filter(Boolean));

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function entryInfo(type) { return entryMeta[type] || { title: "业务入口", subtitle: "", icon: CircleCheck }; }
function packagePrice(product) {
  const price = Number(product && product.priceFen || 0) / 100;
  return price ? `¥${price.toLocaleString("zh-CN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}` : "-";
}
function packageSummary(product) {
  const items = Array.isArray(product && product.packageItems) ? product.packageItems : [];
  const totalBoxes = Number(product && product.totalBoxes || items.reduce((total, item) => total + Number(item.quantity || 0), 0));
  if (items.length && totalBoxes) return `${items.length} 类产品 · 共 ${totalBoxes} 盒`;
  return product && product.packageSummary || "品牌合作方案";
}
async function decoratePackages(products) {
  return Promise.all((products || []).map(async (product) => ({ ...product, previewImage: product.coverImage ? await resolveCloudFileUrl(product.coverImage).catch(() => "") : "" })));
}
function applyConfig(config) {
  if (formal) {
    if (config?.formalHome !== true || !Number.isSafeInteger(config.revision) || config.revision < 0) {
      throw new Error("正式首页维护服务尚未就绪");
    }
    configurationRevision.value = config.revision;
  }
  const source = clone(config || {});
  form.enabled = source.enabled !== false;
  Object.assign(form.hero, source.hero || {});
  Object.assign(form.brand, source.brand || {});
  form.quickEntries = source.quickEntries || [];
  form.featuredPackages = (source.featuredPackages || []).slice().sort((left, right) => Number(left.sort || 0) - Number(right.sort || 0));
  if (formal) form.featuredPackages = form.featuredPackages.filter((item) => packageOptions.value.some((product) => product._id === item.productId));
  form.brandServices = source.brandServices || [];
  selectedPackageIds.value = form.featuredPackages.map((item) => item.productId);
}
async function load() {
  loading.value = true;
  loaded.value = false;
  try {
    const [config, products] = await Promise.all([getHomeConfig(), listProducts({ page: 1, pageSize: 100, productType: "PACKAGE", enabled: true })]);
    packageOptions.value = await decoratePackages(products.list || []);
    applyConfig(config);
    heroPreview.value = form.hero.image ? await resolveCloudFileUrl(form.hero.image).catch(() => "") : "";
    loaded.value = true;
  } catch (error) {
    console.error("[home-config] load failed", error);
    ElMessage.error("首页运营内容加载失败，请稍后重试");
  } finally { loading.value = false; }
}
function validateImage(file) {
  if (!file || !["image/jpeg", "image/png"].includes(file.type)) throw new Error("请选择 JPG 或 PNG 格式的图片");
  if (file.size > 5 * 1024 * 1024) throw new Error("图片大小不能超过 5MB");
}
function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer); const chunkSize = 0x8000; let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  return window.btoa(binary);
}
function getUploadErrorMessage(error) {
  if (error && error.code === "INVALID_IMAGE_TYPE") return "图片上传失败：请使用 JPG 或 PNG 格式的图片。";
  if (error && error.code === "IMAGE_TOO_LARGE") return "图片上传失败：图片大小不能超过 5MB。";
  const message = String(error && error.message || "");
  if (message.includes("JPG") || message.includes("PNG")) return "图片上传失败：请使用 JPG 或 PNG 格式的图片。";
  if (message.includes("5MB")) return "图片上传失败：图片大小不能超过 5MB。";
  return "图片上传失败。请检查图片格式、大小或网络后重新上传。";
}
async function uploadHero(option) {
  if (formal && !loaded.value) return option.onError(new Error("请先加载正式首页配置"));
  heroUploading.value = true; uploadError.value = "";
  try {
    const file = option.file.raw || option.file;
    validateImage(file);
    const result = await uploadHomeHero(arrayBufferToBase64(await file.arrayBuffer()), file.type);
    form.hero.image = result.fileID;
    heroPreview.value = await resolveCloudFileUrl(form.hero.image);
    option.onSuccess({}); ElMessage.success("首页主视觉图已上传");
  } catch (error) {
    console.error("[home-config] hero upload failed", error);
    uploadError.value = getUploadErrorMessage(error);
    option.onError(error); ElMessage.error("图片上传失败，请重新上传");
  } finally { heroUploading.value = false; }
}
function clearHero() { form.hero.image = ""; heroPreview.value = ""; uploadError.value = ""; }
function isFeatured(productId) { return selectedPackageIds.value.includes(productId); }
function togglePackage(productId) { updateFeaturedPackages(isFeatured(productId) ? selectedPackageIds.value.filter((id) => id !== productId) : [...selectedPackageIds.value, productId]); }
function updateFeaturedPackages(ids) {
  const existing = new Map(form.featuredPackages.map((item) => [item.productId, item]));
  selectedPackageIds.value = ids;
  form.featuredPackages = ids.map((productId, index) => ({ productId, sort: index + 1, ...(existing.get(productId) || {}) }));
}
function moveItem(list, index, delta) { const target = index + delta; if (target >= 0 && target < list.length) [list[index], list[target]] = [list[target], list[index]]; }
function beginDrag(listName, index, event) { dragSource = { listName, index }; event.dataTransfer.effectAllowed = "move"; }
function dropItem(listName, list, index) { if (!dragSource || dragSource.listName !== listName || dragSource.index === index) return; const [item] = list.splice(dragSource.index, 1); list.splice(index, 0, item); dragSource = null; }
function finishDrag() { dragSource = null; }
function addBrandService() { if (form.brandServices.length < 6) form.brandServices.push({ title: "", icon: "" }); }
function removeBrandService(index) { form.brandServices.splice(index, 1); }
async function save() {
  if (saving.value || (formal && (!loaded.value || heroUploading.value))) return;
  const config = {
    enabled: form.enabled,
    hero: { bannerType: form.hero.bannerType === "template" ? "template" : "image", image: form.hero.image || "", title: String(form.hero.title || "").trim(), subtitle: String(form.hero.subtitle || "").trim(), buttonText: String(form.hero.buttonText || "").trim() },
    brand: { slogan: String(form.brand.slogan || "").trim(), description: String(form.brand.description || "").trim() },
    quickEntries: form.quickEntries.map((item) => ({ type: item.type, title: item.title, icon: item.icon || "", enabled: item.enabled !== false })),
    featuredPackages: form.featuredPackages.map((item, index) => ({ productId: item.productId, sort: index + 1 })),
    brandServices: form.brandServices.map((item) => ({ title: String(item.title || "").trim(), icon: item.icon || "" })).filter((item) => item.title)
  };
  saving.value = true;
  try { applyConfig(await saveHomeConfig(config, formal ? configurationRevision.value : undefined)); ElMessage.success("首页配置保存成功"); }
  catch (error) { console.error("[home-config] save failed", { code: error && error.code }); ElMessage.error(error && error.message || "首页配置保存失败，请稍后重试"); }
  finally { saving.value = false; }
}
onMounted(load);
</script>

<template>
  <section class="page-shell home-operation-page" v-loading="loading">
    <PageHeader title="首页运营" description="管理小程序首页展示内容。"><template #actions><el-button type="primary" size="large" :loading="saving" :disabled="formal && (!loaded || heroUploading)" @click="save">保存首页配置</el-button></template></PageHeader>
    <el-alert v-if="formal && !loading && !loaded" title="正式首页配置加载失败" type="error" show-icon :closable="false"><el-button link @click="load">重试</el-button></el-alert>
    <div v-if="!formal || loaded" class="operation-layout">
      <main class="operation-main">
        <section class="operation-section hero-section"><div class="section-heading"><div><span class="section-kicker">HOME HERO</span><h2>首页首屏</h2><p>上传具有品牌氛围的主视觉图片，首屏将优先展示此内容。</p></div><el-switch v-model="form.enabled" active-text="启用首页" inactive-text="暂不展示" /></div><div class="hero-editor"><div class="hero-upload-box"><img v-if="heroPreview" :src="heroPreview" alt="首页主视觉图预览" /><div v-else class="hero-upload-placeholder"><el-icon><Picture /></el-icon><strong>首页主视觉图</strong><span>上传后显示在小程序首屏</span></div></div><div class="hero-form"><el-form label-position="top" class="editor-form"><el-form-item label="展示模式"><el-radio-group v-model="form.hero.bannerType"><el-radio-button value="image">纯图片</el-radio-button><el-radio-button value="template">模板叠加</el-radio-button></el-radio-group><p class="field-hint">纯图片不会覆盖海报文字；模板叠加才显示标题、文案和按钮。</p></el-form-item></el-form><el-upload :show-file-list="false" :http-request="uploadHero" accept="image/jpeg,image/png"><el-button type="primary" :loading="heroUploading">{{ uploadError ? "重新上传" : "上传图片" }}</el-button></el-upload><el-button v-if="heroPreview" link type="danger" @click="clearHero">移除当前图片</el-button><p class="field-hint">建议尺寸：750 × 1000 px</p><p class="field-hint">支持 JPG / PNG，大小限制 5MB 以内</p><el-alert v-if="uploadError" :title="uploadError" type="error" :closable="false" show-icon /><el-form v-if="form.hero.bannerType === 'template'" label-position="top" class="editor-form"><el-form-item label="主标题"><el-input v-model="form.hero.title" maxlength="40" show-word-limit /></el-form-item><el-form-item label="副标题"><el-input v-model="form.hero.subtitle" maxlength="80" show-word-limit /></el-form-item><el-form-item label="按钮文字"><el-input v-model="form.hero.buttonText" maxlength="20" show-word-limit /></el-form-item></el-form></div></div></section>
        <section class="operation-section"><div class="section-heading"><div><span class="section-kicker">BRAND</span><h2>品牌介绍</h2><p>用简洁的品牌语言补充首页首屏。</p></div></div><div class="brand-fields"><el-form-item label="品牌口号"><el-input v-model="form.brand.slogan" maxlength="40" show-word-limit /></el-form-item><el-form-item label="品牌简介"><el-input v-model="form.brand.description" maxlength="80" show-word-limit /></el-form-item></div></section>
        <section class="operation-section"><div class="section-heading"><div><span class="section-kicker">FEATURED PLANS</span><h2>首页主推方案</h2><p>点击方案卡片即可选择首页展示内容，仅显示已上架的套餐商品。</p></div></div><div v-if="packageOptions.length" class="package-selector"><button v-for="product in packageOptions" :key="product._id" type="button" class="package-option" :class="{ selected: isFeatured(product._id) }" @click="togglePackage(product._id)"><img v-if="product.previewImage" :src="product.previewImage" :alt="product.name" /><div v-else class="package-image-placeholder"><span>臻颜少女</span></div><div class="package-option__content"><span class="package-badge">品牌方案</span><strong>{{ product.name }}</strong><p>{{ packageSummary(product) }}</p><b>{{ packagePrice(product) }}</b></div><el-icon class="package-selected"><CircleCheck /></el-icon></button></div><el-empty v-else description="暂无已上架方案，请先在商品管理中上架套餐商品。" :image-size="72" /><div v-if="featuredPreviewPackages.length" class="sort-strip"><span>首页展示顺序</span><div class="sort-cards"><div v-for="(product, index) in featuredPreviewPackages" :key="product._id" class="sort-card" draggable="true" @dragstart="beginDrag('packages', index, $event)" @dragover.prevent @drop="dropItem('packages', form.featuredPackages, index)" @dragend="finishDrag"><b>{{ index + 1 }}</b><span>{{ product.name }}</span><el-button link :disabled="index === 0" @click.stop="moveItem(form.featuredPackages, index, -1)">上移</el-button><el-button link :disabled="index === featuredPreviewPackages.length - 1" @click.stop="moveItem(form.featuredPackages, index, 1)">下移</el-button></div></div></div></section>
        <section class="operation-section"><div class="section-heading"><div><span class="section-kicker">QUICK ACCESS</span><h2>快捷入口</h2><p>可调整入口是否展示和顺序，名称与业务跳转保持固定。</p></div></div><div class="quick-entry-grid"><article v-for="(item, index) in form.quickEntries" :key="item.type" class="quick-entry-card" :class="{ disabled: !item.enabled }" draggable="true" @dragstart="beginDrag('quickEntries', index, $event)" @dragover.prevent @drop="dropItem('quickEntries', form.quickEntries, index)" @dragend="finishDrag"><div class="quick-entry-card__icon"><el-icon><component :is="entryInfo(item.type).icon" /></el-icon></div><div><strong>{{ entryInfo(item.type).title }}</strong><p>{{ entryInfo(item.type).subtitle }}</p></div><el-switch v-model="item.enabled" /><div class="card-order"><el-button link :disabled="index === 0" @click="moveItem(form.quickEntries, index, -1)">上移</el-button><el-button link :disabled="index === form.quickEntries.length - 1" @click="moveItem(form.quickEntries, index, 1)">下移</el-button></div></article></div></section>
        <section class="operation-section"><div class="section-heading"><div><span class="section-kicker">TRUST</span><h2>品牌服务</h2><p>在首页展示精简的品牌信任信息。</p></div><el-button plain @click="addBrandService" :disabled="form.brandServices.length >= 6">添加服务</el-button></div><div class="service-card-grid"><article v-for="(item, index) in form.brandServices" :key="index" class="service-card" draggable="true" @dragstart="beginDrag('services', index, $event)" @dragover.prevent @drop="dropItem('services', form.brandServices, index)" @dragend="finishDrag"><div class="service-card__icon"><el-icon><component :is="serviceIcons[index % serviceIcons.length]" /></el-icon></div><el-input v-model="item.title" maxlength="20" placeholder="例如：正品保障" /><div class="card-order"><el-button link :disabled="index === 0" @click="moveItem(form.brandServices, index, -1)">上移</el-button><el-button link :disabled="index === form.brandServices.length - 1" @click="moveItem(form.brandServices, index, 1)">下移</el-button><el-button link type="danger" @click="removeBrandService(index)">删除</el-button></div></article></div></section>
      </main>
      <aside class="preview-column"><div class="preview-heading"><div><span class="section-kicker">LIVE PREVIEW</span><h2>手机效果预览</h2><p>随当前编辑内容即时更新。</p></div><el-button type="primary" :loading="saving" @click="save">保存</el-button></div><div class="phone-shell"><div class="phone-notch"></div><div class="phone-screen"><header class="phone-top"><b>臻颜少女</b><span>•••</span></header><section class="phone-hero"><img v-if="heroPreview" :src="heroPreview" alt="Banner 预览" /><div v-else class="phone-hero-placeholder"><i></i><i></i></div><div v-if="form.hero.bannerType === 'template'" class="phone-hero-copy"><small>ZHENYAN BEAUTY</small><strong>{{ form.hero.title || "臻颜少女" }}</strong><span>{{ form.hero.subtitle || "美丽事业，从一份方案开始" }}</span><b>{{ form.hero.buttonText || "查看方案" }}</b></div></section><section class="phone-brand"><strong>{{ form.brand.slogan || "专注女性美丽管理" }}</strong><span>{{ form.brand.description || "打造专业美丽事业方案" }}</span></section><section v-if="visibleQuickEntries.length" class="phone-entries"><div v-for="item in visibleQuickEntries" :key="item.type"><el-icon><component :is="entryInfo(item.type).icon" /></el-icon><span>{{ entryInfo(item.type).title }}</span></div></section><section class="phone-plans"><small>SELECTED PLANS</small><h3>臻选方案</h3><article v-for="product in featuredPreviewPackages.slice(0, 2)" :key="product._id"><img v-if="product.previewImage" :src="product.previewImage" :alt="product.name" /><div v-else></div><section><b>{{ product.name }}</b><span>{{ packageSummary(product) }}</span><em>{{ packagePrice(product) }}</em></section></article><p v-if="!featuredPreviewPackages.length">请选择首页主推方案</p></section></div></div></aside>
    </div>
  </section>
</template>

<style scoped>
.home-operation-page{max-width:1540px;margin:0 auto}.operation-layout{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:24px;align-items:start}.operation-main{display:flex;min-width:0;flex-direction:column;gap:20px}.operation-section{padding:26px;border:1px solid var(--ui-border);border-radius:8px;background:var(--ui-surface);box-shadow:var(--ui-shadow)}.section-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;margin-bottom:22px}.section-kicker{display:block;margin-bottom:5px;color:var(--el-color-primary);font-size:11px;font-weight:700;letter-spacing:1.2px}.section-heading h2,.preview-heading h2{margin:0;color:var(--ui-text);font-size:19px;line-height:1.35}.section-heading p,.preview-heading p{margin:6px 0 0;color:var(--ui-text-secondary);font-size:13px;line-height:1.6}.hero-editor{display:grid;grid-template-columns:minmax(250px,.9fr) minmax(280px,1.1fr);gap:24px}.hero-upload-box{position:relative;min-height:258px;overflow:hidden;border-radius:8px;background:#e6efe9}.hero-upload-box img{width:100%;height:258px;display:block;object-fit:cover}.hero-upload-placeholder{height:258px;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;color:#56726a;background:linear-gradient(140deg,#e7f0e9,#c5dfd4)}.hero-upload-placeholder :deep(.el-icon){font-size:34px}.hero-upload-placeholder strong{font-size:16px}.hero-upload-placeholder span{font-size:13px}.hero-form{display:flex;align-items:flex-start;flex-direction:column;gap:9px}.field-hint{margin:0;color:var(--ui-text-secondary);font-size:13px}.hero-form :deep(.el-alert){width:100%;margin:4px 0}.editor-form{width:100%;margin-top:9px}.editor-form :deep(.el-form-item){margin-bottom:14px}.editor-form :deep(.el-form-item:last-child){margin-bottom:0}.brand-fields{display:grid;grid-template-columns:1fr 1fr;gap:16px}.brand-fields :deep(.el-form-item){margin-bottom:0}.package-selector{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.package-option{position:relative;display:grid;grid-template-columns:104px minmax(0,1fr);gap:14px;padding:10px;overflow:hidden;border:1px solid var(--ui-border);border-radius:8px;background:#fff;color:inherit;text-align:left;cursor:pointer;transition:.18s ease}.package-option:hover,.package-option.selected{border-color:var(--el-color-primary);box-shadow:0 8px 18px rgba(28,111,95,.1)}.package-option.selected{background:var(--el-color-primary-light-9)}.package-option img,.package-image-placeholder{width:104px;height:104px;border-radius:6px;object-fit:cover;background:linear-gradient(145deg,#d9eee6,#8fbeae)}.package-image-placeholder{display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;font-weight:700}.package-option__content{display:flex;min-width:0;flex-direction:column;align-items:flex-start;justify-content:center;gap:5px}.package-option__content strong{overflow:hidden;max-width:100%;color:var(--ui-text);font-size:15px;text-overflow:ellipsis;white-space:nowrap}.package-option__content p{display:-webkit-box;margin:0;overflow:hidden;color:var(--ui-text-secondary);font-size:12px;line-height:1.5;-webkit-box-orient:vertical;-webkit-line-clamp:2}.package-option__content>b{color:var(--el-color-primary);font-size:18px}.package-badge{padding:2px 6px;border-radius:3px;background:rgba(33,119,101,.1);color:var(--el-color-primary);font-size:11px}.package-selected{position:absolute;right:10px;top:10px;color:transparent;font-size:20px}.package-option.selected .package-selected{color:var(--el-color-primary)}.sort-strip{display:flex;align-items:flex-start;gap:16px;margin-top:18px;padding-top:16px;border-top:1px solid var(--ui-border);color:var(--ui-text-secondary);font-size:13px}.sort-strip>span{padding-top:9px;white-space:nowrap}.sort-cards{display:flex;flex:1;min-width:0;flex-direction:column;gap:8px}.sort-card,.quick-entry-card,.service-card{cursor:grab}.sort-card{display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--ui-border);border-radius:6px;background:var(--ui-surface-muted)}.sort-card>b{display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:var(--el-color-primary-light-8);color:var(--el-color-primary);font-size:12px}.sort-card span{overflow:hidden;flex:1;color:var(--ui-text);text-overflow:ellipsis;white-space:nowrap}.quick-entry-grid,.service-card-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.quick-entry-card,.service-card{display:grid;align-items:center;grid-template-columns:38px minmax(0,1fr) auto;gap:11px;padding:14px;border:1px solid var(--ui-border);border-radius:8px;background:var(--ui-surface-muted)}.quick-entry-card.disabled{opacity:.56}.quick-entry-card__icon,.service-card__icon{display:flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:8px;background:#dceee7;color:var(--el-color-primary);font-size:20px}.quick-entry-card strong{display:block;color:var(--ui-text);font-size:14px}.quick-entry-card p{margin:4px 0 0;overflow:hidden;color:var(--ui-text-secondary);font-size:12px;text-overflow:ellipsis;white-space:nowrap}.card-order{grid-column:2 / -1;display:flex;gap:8px}.service-card{grid-template-columns:38px minmax(0,1fr)}.service-card__icon{background:#f3ede0;color:#aa824d}.preview-column{position:sticky;top:18px}.preview-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:14px}.phone-shell{position:relative;width:326px;margin:0 auto;padding:22px 9px 10px;border:8px solid #1e2925;border-radius:38px;background:#1e2925;box-shadow:0 20px 44px rgba(34,45,40,.2)}.phone-notch{position:absolute;left:50%;top:8px;width:94px;height:16px;transform:translateX(-50%);border-radius:12px;background:#0f1714}.phone-screen{overflow:hidden;border-radius:22px;background:#fbfaf6}.phone-top{display:flex;align-items:center;justify-content:space-between;padding:13px 13px 10px;background:#fbfaf6;color:#21312c;font-size:12px}.phone-top span{padding:2px 8px;border-radius:10px;background:#e1eee8;color:#247767}.phone-hero{position:relative;height:202px;overflow:hidden;background:#c8e1d7}.phone-hero>img{width:100%;height:100%;object-fit:cover}.phone-hero-placeholder{position:absolute;inset:0;overflow:hidden;background:linear-gradient(135deg,#2c7568,#9dcfc0 62%,#ede1c9)}.phone-hero-placeholder i{position:absolute;display:block;border-radius:50%;background:rgba(255,255,255,.26)}.phone-hero-placeholder i:first-child{right:-26px;top:24px;width:138px;height:138px}.phone-hero-placeholder i:last-child{left:58px;bottom:-38px;width:108px;height:108px}.phone-hero-copy{position:absolute;inset:0;display:flex;align-items:flex-start;justify-content:center;flex-direction:column;gap:6px;padding:22px;color:#fff;background:linear-gradient(90deg,rgba(21,74,63,.68),rgba(21,74,63,.08) 72%)}.phone-hero-copy small{font-size:8px;letter-spacing:1.4px}.phone-hero-copy strong{font-size:23px;letter-spacing:1.5px}.phone-hero-copy span{max-width:160px;font-size:10px;line-height:1.45}.phone-hero-copy b{margin-top:5px;padding:6px 12px;border-radius:12px;background:#fff;color:#287263;font-size:10px}.phone-brand{padding:12px 13px;border-bottom:1px solid #edf0ed}.phone-brand strong{display:block;color:#29332f;font-size:12px}.phone-brand span{display:block;margin-top:4px;color:#7f8884;font-size:9px}.phone-entries{display:grid;grid-template-columns:repeat(4,1fr);padding:12px 6px;border-bottom:1px solid #edf0ed}.phone-entries>div{display:flex;align-items:center;flex-direction:column;gap:5px;min-width:0;color:#337d6e}.phone-entries :deep(.el-icon){font-size:17px}.phone-entries span{max-width:60px;overflow:hidden;color:#626c68;font-size:9px;text-overflow:ellipsis;white-space:nowrap}.phone-plans{padding:13px}.phone-plans>small{color:#b28b57;font-size:8px;letter-spacing:1px}.phone-plans h3{margin:3px 0 8px;color:#28332e;font-size:16px}.phone-plans article{display:flex;gap:8px;margin-top:8px;padding:8px;border-radius:7px;background:#fff;box-shadow:0 3px 10px rgba(37,78,67,.08)}.phone-plans article>img,.phone-plans article>div{width:45px;height:45px;border-radius:5px;object-fit:cover;background:linear-gradient(135deg,#d8eee5,#68ad9b)}.phone-plans article section{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}.phone-plans b,.phone-plans span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.phone-plans b{color:#26312e;font-size:10px}.phone-plans span{color:#818985;font-size:8px}.phone-plans em{color:#227565;font-size:11px;font-style:normal;font-weight:700}.phone-plans>p{margin:15px 0 3px;color:#909995;font-size:10px;text-align:center}@media (max-width:1260px){.operation-layout{grid-template-columns:1fr}.preview-column{position:static}.preview-heading{max-width:360px;margin:0 auto 14px}}@media (max-width:760px){.hero-editor,.brand-fields,.package-selector,.quick-entry-grid,.service-card-grid{grid-template-columns:1fr}.operation-section{padding:20px}.section-heading{gap:12px}.hero-upload-box,.hero-upload-box img{min-height:210px;height:210px}.sort-strip{flex-direction:column;gap:8px}.phone-shell{transform:scale(.92);transform-origin:top center;margin-bottom:-30px}}
</style>
