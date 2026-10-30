<script setup>
import { onMounted, reactive, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { listProducts, setProductEnabled, setProductRecommended, deleteProduct, ensureOfficialPackages } from "../services/product";
import { listCategories } from "../services/category";
import { resolveCloudFileUrl } from "../utils/cloud-file";
import { fenToYuan } from "../utils/money";
import { friendlyError } from "../utils/errors";
import { getProductTypeLabel } from "../utils/status";

const router = useRouter();
const route = useRoute();
const loading = ref(false);
const rows = ref([]);
const categories = ref([]);
const total = ref(0);
const lowStockThreshold = ref(5);
const filters = reactive({ keyword: "", productType: "", categoryId: "", enabled: "", stockWarning: false, page: 1, pageSize: 20 });
const categoryName = (id) => (categories.value.find((item) => item._id === id) || {}).name || "未分类";

async function load() {
  loading.value = true;
  try {
    const result = await listProducts({ keyword: filters.keyword.trim(), productType: filters.productType, categoryId: filters.categoryId, enabled: filters.enabled === "" ? undefined : filters.enabled === "true", stockWarning: filters.stockWarning, page: filters.page, pageSize: filters.pageSize });
    rows.value = result.list || [];
    total.value = result.total || 0;
    lowStockThreshold.value = Number.isInteger(result.lowStockThreshold) ? result.lowStockThreshold : 5;
    await Promise.all(rows.value.map(async (row) => { if (row.coverImage) { try { row.coverUrl = await resolveCloudFileUrl(row.coverImage); } catch (error) { row.coverUrl = ""; } } }));
  } catch (error) { ElMessage.error(friendlyError(error, "商品加载失败，请稍后重试")); } finally { loading.value = false; }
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
async function remove(row) { try { await ElMessageBox.confirm(`确定删除“${row.name}”吗？删除后商品将从商品库移除，历史订单不受影响。日常运营更建议先下架。`, "删除商品", { type: "warning", confirmButtonText: "确认删除", cancelButtonText: "取消", confirmButtonClass: "el-button--danger" }); await deleteProduct(row._id); ElMessage.success("商品已删除"); await load(); } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "删除失败，请稍后重试")); } }
function handleMore(command, row) { if (command === "enabled") toggleEnabled(row); if (command === "recommended") toggleRecommended(row); if (command === "delete") remove(row); }
async function initializePackages() { try { const { value } = await ElMessageBox.prompt("请输入两个缺失套餐的初始库存。已存在套餐不会被覆盖。", "补齐正式套餐", { confirmButtonText: "确认补齐", cancelButtonText: "取消", inputValue: "0", inputPattern: /^\d+$/, inputErrorMessage: "请输入0或以上的整数库存" }); const result = await ensureOfficialPackages(Number(value)); const created = (result.packages || []).filter((item) => item.action === "created").length; ElMessage.success(created ? `已创建 ${created} 个缺失套餐` : "正式套餐已存在，无需重复创建"); await load(); } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "套餐补齐失败，请稍后重试")); } }
onMounted(async () => { openFromQuery(); await loadCategories(); await load(); });
</script>

<template>
  <section class="page-shell">
    <PageHeader title="商品管理" description="管理商品价格、库存、推荐和销售状态。"><template #actions><el-button @click="initializePackages">补齐正式套餐</el-button><el-button type="primary" @click="router.push('/products/new')">新增商品</el-button></template></PageHeader>
    <div class="toolbar-card"><div class="toolbar"><el-input v-model="filters.keyword" class="toolbar__grow" clearable placeholder="搜索商品名称" @keyup.enter="query" /><el-select v-model="filters.productType" placeholder="全部类型" style="width:130px"><el-option label="全部类型" value="" /><el-option label="套餐" value="PACKAGE" /><el-option label="单品" value="SINGLE" /></el-select><el-select v-model="filters.categoryId" clearable placeholder="全部分类" style="width:160px"><el-option v-for="item in categories" :key="item._id" :label="item.name" :value="item._id" /></el-select><el-select v-model="filters.enabled" placeholder="全部状态" style="width:140px"><el-option label="全部状态" value="" /><el-option label="已上架" value="true" /><el-option label="已下架" value="false" /></el-select><el-checkbox v-model="filters.stockWarning">只看库存预警（{{ lowStockThreshold }} 件及以下）</el-checkbox><div class="toolbar__actions"><el-button type="primary" @click="query">查询</el-button><el-button @click="reset">重置</el-button></div></div></div>
    <div class="section-card" v-loading="loading">
      <el-table v-if="rows.length" :data="rows" row-key="_id" border>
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
        <el-table-column label="操作" width="150" fixed="right"><template #default="{ row }"><el-button link type="primary" @click="editProduct(row)">编辑</el-button><el-dropdown trigger="click" @command="(command) => handleMore(command, row)"><el-button link>更多 <el-icon><ArrowDown /></el-icon></el-button><template #dropdown><el-dropdown-menu><el-dropdown-item command="enabled">{{ row.enabled ? "下架" : "上架" }}</el-dropdown-item><el-dropdown-item command="recommended">{{ row.recommended ? "取消推荐" : "设为推荐" }}</el-dropdown-item><el-dropdown-item command="delete" divided class="danger-text">删除商品</el-dropdown-item></el-dropdown-menu></template></el-dropdown></template></el-table-column>
      </el-table>
      <EmptyState v-else title="暂无商品" description="可以调整筛选条件，或先新增一个商品。" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[20, 50, 100]" :total="total" @current-change="() => { persistFilters(); load(); }" @size-change="query" /></div>
    </div>
  </section>
</template>
