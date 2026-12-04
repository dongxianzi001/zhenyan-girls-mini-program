<script setup>
import { onMounted, reactive, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { listProducts, setProductEnabled, setProductRecommended, ensureOfficialPackages, updateFormalPackageAvailability } from "../services/product";
import { listCategories } from "../services/category";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { fenToYuan } from "../utils/money";
import { friendlyError } from "../utils/errors";
import { getProductTypeLabel } from "../utils/status";

const router = useRouter();
const route = useRoute();
const loading = ref(false);
const imagesOnly = ref(false);
const formalCatalog = ref(false);
const catalogLoaded = ref(false);
const catalogSaving = ref(false);
const loadError = ref("");
const rows = ref([]);
const categories = ref([]);
const total = ref(0);
const lowStockThreshold = ref(5);
const filters = reactive({ keyword: "", productType: "", categoryId: "", enabled: "", stockWarning: false, page: 1, pageSize: 20 });
const categoryName = (id) => (categories.value.find((item) => item._id === id) || {}).name || "未分类";

let loadRevision = 0;
async function load() {
  const revision = ++loadRevision;
  loading.value = true;
  loadError.value = "";
  try {
    const result = await listProducts({ economicDomain: "V3", keyword: filters.keyword.trim(), productType: filters.productType, categoryId: filters.categoryId, enabled: filters.enabled === "" ? undefined : filters.enabled === "true", stockWarning: filters.stockWarning, page: filters.page, pageSize: filters.pageSize });
    const nextRows = result.list || [];
    if (revision !== loadRevision) return;
    rows.value = nextRows;
    imagesOnly.value = result.imagesOnly === true;
    formalCatalog.value = result.formalCatalog === true;
    catalogLoaded.value = true;
    total.value = result.total || 0;
    lowStockThreshold.value = Number.isInteger(result.lowStockThreshold) ? result.lowStockThreshold : 5;
    for (const row of rows.value) {
      if (!row.coverImage) continue;
      void resolveCloudFileUrl(row.coverImage).then((url) => {
        if (revision === loadRevision) row.coverUrl = url;
      }).catch(() => {});
    }
  } catch (error) {
    if (revision !== loadRevision) return;
    rows.value = [];
    catalogLoaded.value = false;
    total.value = 0;
    loadError.value = friendlyError(error, "商品加载失败，请稍后重试");
  } finally { if (revision === loadRevision) loading.value = false; }
}
async function loadCategories() { try { categories.value = (await listCategories({ page: 1, pageSize: 100 })).list || []; } catch (error) { ElMessage.error(friendlyError(error, "分类加载失败，请稍后重试")); } }
function persistFilters() {
  const query = {};
  if (filters.keyword.trim()) query.keyword = filters.keyword.trim();
  if (filters.productType) query.productType = filters.productType;
  if (filters.categoryId) query.categoryId = filters.categoryId;
  if (filters.enabled) query.enabled = filters.enabled;
  if (filters.stockWarning) query.stockWarning = "1";
  if (filters.page > 1) query.page = String(filters.page);
  router.replace({ path: "/products", query });
}
function query() { filters.page = 1; persistFilters(); load(); }
function reset() { Object.assign(filters, { keyword: "", productType: "", categoryId: "", enabled: "", stockWarning: false, page: 1 }); router.replace({ path: "/products" }); load(); }
function openFromQuery() { filters.stockWarning = route.query.stockWarning === "1"; filters.keyword = String(route.query.keyword || ""); filters.productType = String(route.query.productType || ""); filters.categoryId = String(route.query.categoryId || ""); filters.enabled = route.query.enabled === undefined ? "" : String(route.query.enabled); filters.page = Number(route.query.page) > 0 ? Number(route.query.page) : 1; }
function editProduct(row) { router.push({ path: "/products/" + row._id, query: { keyword: filters.keyword || undefined, productType: filters.productType || undefined, categoryId: filters.categoryId || undefined, enabled: filters.enabled || undefined, stockWarning: filters.stockWarning ? "1" : undefined, page: filters.page > 1 ? String(filters.page) : undefined } }); }
async function toggleEnabled(row) { const next = !row.enabled; try { await setProductEnabled(row._id, next); ElMessage.success(next ? "商品已上架" : "商品已下架"); await load(); } catch (error) { ElMessage.error(friendlyError(error)); await load(); } }
async function toggleRecommended(row) { const next = !row.recommended; try { await setProductRecommended(row._id, next); ElMessage.success(next ? "已设为首页推荐" : "已取消首页推荐"); await load(); } catch (error) { ElMessage.error(friendlyError(error)); await load(); } }
function handleMore(command, row) { if (command === "enabled") toggleEnabled(row); if (command === "recommended") toggleRecommended(row); }
async function initializePackages() {
  if (!catalogLoaded.value || catalogSaving.value || (imagesOnly.value && !formalCatalog.value)) return;
  catalogSaving.value = true;
  try {
    let stock = 0;
    if (formalCatalog.value) {
      await ElMessageBox.confirm("只补齐缺失的固定套餐。新增套餐为零库存、已下架。", "补齐正式套餐", { type: "warning" });
    } else {
      const { value } = await ElMessageBox.prompt("请输入缺失 TEST 套餐的初始库存。已存在套餐不会被覆盖。", "补齐 TEST 套餐",
        { inputValue: "0", inputPattern: /^\d+$/, inputErrorMessage: "请输入0或以上的整数库存" });
      stock = Number(value);
    }
    const result = await ensureOfficialPackages(stock);
    const created = (result.packages || []).filter((item) => item.action === "created").length;
    ElMessage.success(created ? `已创建 ${created} 个缺失套餐` : "固定套餐已存在，无需重复创建");
    await load();
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "套餐补齐失败，请稍后重试"));
  } finally {
    catalogSaving.value = false;
  }
}

const isFixedPackage = (row) => row.productType === "PACKAGE" && ["PRINCIPAL", "PARTNER", "MASK"].includes(row.packageCode);

async function changeFormalAvailability(row, changeStock) {
  if (!catalogLoaded.value || !formalCatalog.value || catalogSaving.value) return;
  catalogSaving.value = true;
  try {
    let stock = row.stock;
    const enabled = changeStock ? row.enabled : !row.enabled;
    if (changeStock) {
      const { value } = await ElMessageBox.prompt(`请输入「${row.name}」的实际可售库存`, "调整库存", {
        inputValue: String(stock), inputPattern: /^\d+$/, inputErrorMessage: "请输入0或以上的整数库存"
      });
      stock = Number(value);
    } else {
      const action = enabled ? "上架" : "下架";
      await ElMessageBox.confirm(`确认${action}「${row.name}」？`, `确认${action}`, { type: "warning" });
    }
    await updateFormalPackageAvailability(row._id, stock, enabled, row.stock, row.enabled);
    ElMessage.success("商品状态已保存");
    await load();
  } catch (error) {
    if (error !== "cancel" && error !== "close") {
      ElMessage.error(friendlyError(error, "商品状态保存失败，请稍后重试"));
      await load();
    }
  } finally {
    catalogSaving.value = false;
  }
}
onMounted(async () => { openFromQuery(); await loadCategories(); await load(); });
</script>

<template>
  <section class="page-shell">
    <PageHeader title="商品管理" :description="formalCatalog ? '维护正式套餐的库存、上架状态和图片。' : imagesOnly ? '维护正式商品的封面、首页图和详情图。' : '管理商品价格、库存、推荐和销售状态。'">
      <template #actions>
        <el-button v-if="catalogLoaded && (!imagesOnly || formalCatalog)" :loading="catalogSaving" @click="initializePackages">{{ formalCatalog ? "补齐正式套餐" : "补齐 TEST 套餐" }}</el-button>
        <el-button v-if="catalogLoaded && !imagesOnly" type="primary" @click="router.push('/products/new')">新增商品</el-button>
      </template>
    </PageHeader>
    <el-alert title="后台确认到账时扣减库存；未付款订单不占用库存。" type="info" :closable="false" show-icon />
    <div class="toolbar-card"><div class="toolbar"><el-input v-model="filters.keyword" class="toolbar__grow" clearable placeholder="搜索商品名称" @keyup.enter="query" /><el-select v-model="filters.productType" placeholder="全部类型" style="width:130px"><el-option label="全部类型" value="" /><el-option label="套餐" value="PACKAGE" /><el-option label="单品" value="SINGLE" /></el-select><el-select v-model="filters.categoryId" clearable placeholder="全部分类" style="width:160px"><el-option v-for="item in categories" :key="item._id" :label="item.name" :value="item._id" /></el-select><el-select v-model="filters.enabled" placeholder="全部状态" style="width:140px"><el-option label="全部状态" value="" /><el-option label="已上架" value="true" /><el-option label="已下架" value="false" /></el-select><el-checkbox v-model="filters.stockWarning">只看库存预警（{{ lowStockThreshold }} 件及以下）</el-checkbox><div class="toolbar__actions"><el-button type="primary" @click="query">查询</el-button><el-button @click="reset">重置</el-button></div></div></div>
    <div class="section-card" v-loading="loading">
      <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" show-icon><el-button link @click="load">重试</el-button></el-alert>
      <el-table v-else-if="rows.length" :data="rows" row-key="_id" border>
        <el-table-column label="图片" width="78"><template #default="{ row }"><img v-if="row.coverUrl" :src="row.coverUrl" class="table-image" alt="商品封面" @error="row.coverUrl = ''"><div v-else class="image-placeholder">暂无图片</div></template></el-table-column>
        <el-table-column label="商品名称" min-width="190"><template #default="{ row }"><strong>{{ row.name }}</strong><div class="muted">{{ row.subtitle || "暂无副标题" }}</div></template></el-table-column>
        <el-table-column label="类型" width="80"><template #default="{ row }"><el-tag type="info">{{ getProductTypeLabel(row.productType) }}</el-tag></template></el-table-column>
        <el-table-column label="分类" width="110"><template #default="{ row }">{{ row.productType === 'PACKAGE' ? '-' : categoryName(row.categoryId) }}</template></el-table-column>
        <el-table-column label="售价" width="110"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.priceFen) }}</span></template></el-table-column>
        <el-table-column label="库存" width="105"><template #default="{ row }"><span :class="row.stock === 0 ? 'stock-empty' : row.stock <= lowStockThreshold ? 'stock-warning' : ''">{{ row.stock }}</span><div v-if="row.stock === 0" class="danger-text">缺货</div><div v-else-if="row.stock <= lowStockThreshold" class="warning-text">库存预警</div></template></el-table-column>
        <el-table-column label="销量" width="90"><template #default="{ row }">{{ row.salesCount || 0 }} {{ row.productType === 'PACKAGE' ? '单' : '件' }}</template></el-table-column>
        <el-table-column label="推荐" width="92"><template #default="{ row }"><el-tag :type="row.recommended ? 'success' : 'info'">{{ row.recommended ? "已推荐" : "普通" }}</el-tag></template></el-table-column>
        <el-table-column label="销售状态" width="95"><template #default="{ row }"><el-tag :type="row.enabled ? 'success' : 'info'">{{ row.enabled ? "已上架" : "已下架" }}</el-tag></template></el-table-column>
        <el-table-column label="更新时间" width="155"><template #default="{ row }"><span class="muted">{{ row.updatedAt ? new Date(row.updatedAt).toLocaleString('zh-CN') : '-' }}</span></template></el-table-column>
        <el-table-column label="操作" :width="formalCatalog ? 215 : 150" fixed="right">
          <template #default="{ row }">
            <template v-if="row.economicDomain === 'V3'">
              <el-button link type="primary" @click="editProduct(row)">{{ imagesOnly ? "维护图片" : "编辑" }}</el-button>
              <template v-if="formalCatalog && isFixedPackage(row)">
                <el-button link :disabled="catalogSaving" @click="changeFormalAvailability(row, true)">调整库存</el-button>
                <el-button link :disabled="catalogSaving" @click="changeFormalAvailability(row, false)">{{ row.enabled ? "下架" : "上架" }}</el-button>
              </template>
              <el-dropdown v-if="!imagesOnly" trigger="click" @command="(command) => handleMore(command, row)">
                <el-button link>更多 <el-icon><ArrowDown /></el-icon></el-button>
                <template #dropdown><el-dropdown-menu>
                  <el-dropdown-item command="enabled">{{ row.enabled ? "下架" : "上架" }}</el-dropdown-item>
                  <el-dropdown-item command="recommended">{{ row.recommended ? "取消推荐" : "设为推荐" }}</el-dropdown-item>
                </el-dropdown-menu></template>
              </el-dropdown>
            </template>
            <span v-else>历史商品只读</span>
          </template>
        </el-table-column>
      </el-table>
      <EmptyState v-else title="暂无商品" :description="formalCatalog ? '可清除筛选条件，或补齐正式套餐。' : '可清除筛选条件后重试。'" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[20, 50, 100]" :total="total" @current-change="() => { persistFilters(); load(); }" @size-change="query" /></div>
    </div>
  </section>
</template>
