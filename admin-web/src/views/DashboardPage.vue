<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { Refresh } from "@element-plus/icons-vue";
import PageHeader from "../components/PageHeader.vue";
import OrderStatusTag from "../components/OrderStatusTag.vue";
import EmptyState from "../components/EmptyState.vue";
import { getDashboardStats, getRecentOrders } from "../services/dashboard";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const router = useRouter();
const loading = ref(false);
const error = ref("");
const recentOrders = ref([]);
const stats = ref({ productCount: 0, enabledProductCount: 0, lowStockProductCount: 0, lowStockThreshold: 5, orderCount: 0, pendingPaymentCount: 0, paidCount: 0 });
const v3CountsAvailable = computed(() => stats.value.actionableOrderDomain === "V3");
const paymentReviewAvailable = computed(() => v3CountsAvailable.value && Number.isSafeInteger(stats.value.paymentReviewCount) && stats.value.paymentReviewCount >= 0);
let loadRevision = 0;
let active = true;

const cards = computed(() => [
  { key: "productCount", label: "商品总数", caption: "商品库全部商品" },
  { key: "enabledProductCount", label: "已上架商品", caption: "当前正在销售" },
  { key: "lowStockProductCount", label: "库存预警", caption: `库存不高于 ${stats.value.lowStockThreshold} 件，含下架及历史商品`, path: "/products?stockWarning=1" },
  { key: "orderCount", label: "订单总数", caption: "历史订单累计" },
  ...(v3CountsAvailable.value ? [
    { key: "pendingPaymentCount", label: "V3 待付款", caption: "按订单状态统计，可能包含待关闭的过期订单", path: "/orders?status=PENDING_PAYMENT&economicDomain=V3" },
    ...(paymentReviewAvailable.value ? [{ key: "paymentReviewCount", label: "V3 付款待审核", caption: "核对测试付款申报", path: "/orders?status=PAYMENT_REVIEW&economicDomain=V3" }] : []),
    { key: "paidCount", label: "V3 待发货", caption: "需要尽快处理", path: "/orders?status=PAID&economicDomain=V3" }
  ] : [])
]);

async function load() {
  const revision = ++loadRevision;
  loading.value = true;
  error.value = "";
  try {
    const [nextStats, nextOrders] = await Promise.all([getDashboardStats(), getRecentOrders()]);
    if (!active || revision !== loadRevision) return;
    stats.value = nextStats;
    recentOrders.value = nextOrders.list || [];
  } catch (requestError) {
    if (!active || revision !== loadRevision) return;
    error.value = friendlyError(requestError, "运营数据加载失败，请稍后重试");
    ElMessage.error(error.value);
  } finally {
    if (active && revision === loadRevision) loading.value = false;
  }
}

function openCard(card) { if (card.path) router.push(card.path); }
function orderSummary(row) { return (row.items || []).map((item) => `${item.name} ×${item.quantity}`).join("、") || "-"; }
onMounted(load);
onBeforeUnmount(() => { active = false; loadRevision++; });
</script>

<template>
  <section class="page-shell">
    <PageHeader title="首页" description="查看商城经营概况，优先处理需要关注的事项。">
      <template #actions><el-button :loading="loading" :icon="Refresh" @click="load">刷新数据</el-button></template>
    </PageHeader>

    <el-alert v-if="error" class="dashboard-error" type="error" :title="error" show-icon :closable="false" />
    <el-alert v-else-if="!loading && !v3CountsAvailable" title="V3 待处理订单统计暂不可用，请更新测试环境订单服务。" type="warning" :closable="false" show-icon />
    <el-alert v-else-if="!loading && !paymentReviewAvailable" title="付款审核统计暂不可用，请更新测试环境订单服务。" type="warning" :closable="false" show-icon />

    <div v-if="!error" v-loading="loading" class="dashboard-grid">
      <el-row :gutter="18">
        <el-col v-for="card in cards" :key="card.key" :xs="24" :sm="12" :lg="8">
          <el-card shadow="never" class="metric-card" :class="{ 'is-actionable': card.path }" @click="openCard(card)">
            <el-statistic :title="card.label" :value="stats[card.key]" />
            <div class="metric-card__meta">{{ card.caption }}<span v-if="card.path"> · 点击查看</span></div>
          </el-card>
        </el-col>
      </el-row>
    </div>

    <el-row v-if="!error" :gutter="18">
      <el-col :xs="24" :lg="8">
        <div class="section-card">
          <div class="section-title"><h2>待处理事项</h2><span>优先处理</span></div>
          <div v-if="(paymentReviewAvailable && stats.paymentReviewCount) || (v3CountsAvailable && stats.paidCount) || stats.lowStockProductCount" class="todo-list">
            <div v-if="paymentReviewAvailable && stats.paymentReviewCount" class="todo-item"><div><strong>{{ stats.paymentReviewCount }} 笔 V3 付款申报等待审核</strong><br><span>请核对测试付款信息</span></div><el-button link type="primary" @click="router.push('/orders?status=PAYMENT_REVIEW&economicDomain=V3')">去审核</el-button></div>
            <div v-if="v3CountsAvailable && stats.paidCount" class="todo-item"><div><strong>{{ stats.paidCount }} 笔 V3 订单等待发货</strong><br><span>请及时填写物流信息</span></div><el-button link type="primary" @click="router.push('/orders?status=PAID&economicDomain=V3')">去处理</el-button></div>
            <div v-if="stats.lowStockProductCount" class="todo-item"><div><strong>{{ stats.lowStockProductCount }} 件商品库存预警</strong><br><span>库存不高于 {{ stats.lowStockThreshold }} 件，含下架及历史商品</span></div><el-button link type="primary" @click="router.push('/products?stockWarning=1')">查看商品</el-button></div>
          </div>
          <el-empty v-else :description="paymentReviewAvailable ? '当前暂无待处理事项' : '订单待处理统计暂不可用'" :image-size="72" />
        </div>
      </el-col>
      <el-col :xs="24" :lg="16">
        <div class="section-card" v-loading="loading">
          <div class="section-title"><h2>最近订单</h2><el-button link type="primary" @click="router.push('/orders')">查看全部</el-button></div>
          <EmptyState v-if="!recentOrders.length && !loading" title="暂无订单" />
          <el-table v-else :data="recentOrders" size="small">
            <el-table-column prop="orderNo" label="订单号" min-width="170" />
            <el-table-column prop="receiverName" label="收货人" width="90" />
            <el-table-column label="商品摘要" min-width="180"><template #default="{ row }"><span class="order-summary">{{ orderSummary(row) }}</span></template></el-table-column>
            <el-table-column label="金额" width="100"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.payAmountFen) }}</span></template></el-table-column>
            <el-table-column label="状态" width="90"><template #default="{ row }"><OrderStatusTag :status="row.status" /></template></el-table-column>
            <el-table-column label="操作" width="65"><template #default="{ row }"><el-button link type="primary" @click="router.push('/orders/' + row._id)">查看</el-button></template></el-table-column>
          </el-table>
        </div>
      </el-col>
    </el-row>

    <div class="section-card" style="margin-top: 18px">
      <div class="section-title"><h2>快捷操作</h2><span>常用功能</span></div>
      <div class="quick-actions"><el-button type="primary" @click="router.push('/products/new')">新增商品</el-button><el-button @click="router.push('/orders')">订单管理</el-button><el-button @click="router.push('/categories')">分类管理</el-button></div>
    </div>
  </section>
</template>
