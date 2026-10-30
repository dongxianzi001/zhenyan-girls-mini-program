<script setup>
import { onMounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import OrderStatusTag from "../components/OrderStatusTag.vue";
import EmptyState from "../components/EmptyState.vue";
import { confirmPayment, listOrders, shipOrder } from "../services/order";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const router = useRouter();
const route = useRoute();
const rows = ref([]);
const loading = ref(false);
const total = ref(0);
const shipDialog = ref(false);
const submitting = ref(false);
const selectedOrder = ref(null);
const shipping = reactive({ company: "", trackingNo: "" });
const filters = reactive({ keyword: "", status: "", page: 1, pageSize: 10 });
const statuses = [{ value: "", label: "全部状态" }, { value: "PENDING_PAYMENT", label: "待付款" }, { value: "PAYMENT_REVIEW", label: "付款审核中" }, { value: "PAID", label: "待发货" }, { value: "REFUND_REVIEW", label: "退款审核中" }, { value: "REFUND_PENDING", label: "待实际退款" }, { value: "SHIPPED", label: "待收货" }, { value: "RECEIVED", label: "已完成" }, { value: "REFUNDED", label: "已退款" }, { value: "CLOSED", label: "已关闭" }];

function applyQuery() { filters.status = String(route.query.status || ""); filters.keyword = String(route.query.keyword || ""); }
function orderRowClass({ row }) { return row.status === "PAID" ? "is-pending-shipment" : ""; }
async function load() { loading.value = true; try { const result = await listOrders({ keyword: filters.keyword.trim(), status: filters.status, page: filters.page, pageSize: filters.pageSize }); rows.value = result.list || []; total.value = result.total || 0; } catch (error) { ElMessage.error(friendlyError(error, "订单加载失败，请稍后重试")); } finally { loading.value = false; } }
function query() { filters.page = 1; load(); }
function reset() { Object.assign(filters, { keyword: "", status: "", page: 1 }); router.replace({ path: "/orders" }); }
function orderSummary(row) { return (row.items || []).map((item) => `${item.name} ×${item.quantity}`).join("、") || "-"; }
function openShip(row) { selectedOrder.value = row; Object.assign(shipping, { company: "", trackingNo: "" }); shipDialog.value = true; }
async function confirmShip() { if (!shipping.company.trim() || !shipping.trackingNo.trim()) return ElMessage.warning("请填写物流公司和物流单号"); submitting.value = true; try { await shipOrder({ orderId: selectedOrder.value._id, company: shipping.company.trim(), trackingNo: shipping.trackingNo.trim() }); shipDialog.value = false; ElMessage.success("发货成功"); await load(); } catch (error) { ElMessage.error(friendlyError(error)); } finally { submitting.value = false; } }
async function confirmIncomingPayment(row) { try { await ElMessageBox.confirm("请确认已在第三方平台按订单号和应付金额核实到账。确认后订单将变为待发货，并触发首次付款推荐绑定。", "确认到账", { type: "warning", confirmButtonText: "确认到账", cancelButtonText: "取消" }); await confirmPayment(row._id); ElMessage.success("已确认到账"); await load(); } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error)); } }
watch(() => route.query, () => { applyQuery(); filters.page = 1; load(); }, { deep: true });
onMounted(() => { applyQuery(); load(); });
</script>

<template>
  <section class="page-shell">
    <PageHeader title="订单管理" description="按订单号、收货人或手机号搜索，并优先处理待发货订单。" />
    <div class="toolbar-card"><div class="toolbar"><el-input v-model="filters.keyword" class="toolbar__grow" clearable placeholder="订单号 / 收货人 / 手机号" @keyup.enter="query" /><el-select v-model="filters.status" placeholder="全部状态" style="width:150px"><el-option v-for="item in statuses" :key="item.value" :label="item.label" :value="item.value" /></el-select><div class="toolbar__actions"><el-button type="primary" @click="query">查询</el-button><el-button @click="reset">重置</el-button></div></div></div>
    <div class="section-card" v-loading="loading">
      <el-table v-if="rows.length" :data="rows" row-key="_id" border :row-class-name="orderRowClass">
        <el-table-column label="订单号" min-width="180"><template #default="{ row }"><el-button link type="primary" @click="router.push('/orders/' + row._id)">{{ row.orderNo }}</el-button></template></el-table-column>
        <el-table-column label="下单时间" width="155"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
        <el-table-column prop="receiverName" label="收货人" width="100" />
        <el-table-column prop="maskedPhone" label="手机号" width="125" />
        <el-table-column label="商品摘要" min-width="190"><template #default="{ row }"><span class="order-summary">{{ orderSummary(row) }}</span></template></el-table-column>
        <el-table-column prop="totalQuantity" label="件数" width="70" />
        <el-table-column label="应付金额" width="110"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.payAmountFen) }}</span></template></el-table-column>
        <el-table-column label="状态" width="95"><template #default="{ row }"><div class="status-line"><OrderStatusTag :status="row.status" /><span v-if="row.status === 'PAID'" class="pending-label">待处理</span></div></template></el-table-column>
        <el-table-column label="操作" width="180" fixed="right"><template #default="{ row }"><el-button v-if="row.status === 'PAYMENT_REVIEW'" type="warning" link @click="confirmIncomingPayment(row)">确认到账</el-button><el-button v-if="row.status === 'PAID'" type="primary" link @click="openShip(row)">发货</el-button><el-button link type="primary" @click="router.push('/orders/' + row._id)">详情</el-button></template></el-table-column>
      </el-table>
      <EmptyState v-else title="暂无订单" description="调整筛选条件后再试，或等待商城产生新订单。" />
      <div class="pagination"><el-pagination v-model:current-page="filters.page" v-model:page-size="filters.pageSize" background layout="total, prev, pager, next, sizes" :page-sizes="[10, 20, 50]" :total="total" @current-change="load" @size-change="query" /></div>
    </div>
    <el-dialog v-model="shipDialog" title="填写发货信息" width="480px"><el-alert title="订单状态将更新为待收货，请确认物流信息无误。" type="info" :closable="false" style="margin-bottom:18px" /><el-form label-position="top"><el-form-item label="物流公司 *"><el-input v-model="shipping.company" placeholder="请输入物流公司" /></el-form-item><el-form-item label="物流单号 *"><el-input v-model="shipping.trackingNo" placeholder="请输入物流单号" /></el-form-item></el-form><template #footer><el-button @click="shipDialog=false">取消</el-button><el-button type="primary" :loading="submitting" @click="confirmShip">确认发货</el-button></template></el-dialog>
  </section>
</template>
