<script setup>
import { onMounted, reactive, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import OrderStatusTag from "../components/OrderStatusTag.vue";
import { approveRefund, confirmPayment, confirmRefunded, getOrder, rejectPaymentDeclaration, rejectRefund, shipOrder } from "../services/order";
import { retryIncompleteOrderRewards } from "../services/reward";
import { fenToYuan } from "../utils/money";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const route = useRoute();
const router = useRouter();
const loading = ref(true);
const submitting = ref(false);
const detail = ref(null);
const shipping = reactive({ company: "", trackingNo: "" });

async function load() { loading.value = true; try { detail.value = await getOrder(route.params.id); } catch (error) { detail.value = null; ElMessage.error(friendlyError(error, "订单详情加载失败，请稍后重试")); } finally { loading.value = false; } }
async function confirmIncomingPayment() { try { await ElMessageBox.confirm("请确认已在第三方平台按订单号和应付金额核实到账。", "确认到账", { type: "warning", confirmButtonText: "确认到账", cancelButtonText: "取消" }); submitting.value = true; await confirmPayment(route.params.id); ElMessage.success("已确认到账"); await load(); } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error)); } finally { submitting.value = false; } }
async function returnPaymentDeclaration() { try { const result = await ElMessageBox.prompt("说明未确认到账的原因，订单会退回待付款。", "退回付款申报", { inputPattern: /\S+/, inputErrorMessage: "请填写原因", confirmButtonText: "退回待付款" }); submitting.value = true; await rejectPaymentDeclaration(route.params.id, result.value); ElMessage.success("已退回待付款"); await load(); } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error)); } finally { submitting.value = false; } }
async function approveRefundRequest() { try { await ElMessageBox.confirm("确认退款申请审核通过？请在实际通过第三方渠道退款后，再执行“确认已退款”。", "审核通过", { type: "warning" }); submitting.value = true; await approveRefund(route.params.id, "退款申请审核通过"); ElMessage.success("已进入待实际退款"); await load(); } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error)); } finally { submitting.value = false; } }
async function rejectRefundRequest() { try { const result = await ElMessageBox.prompt("请填写拒绝退款原因，订单将恢复为待发货。", "拒绝退款", { inputPattern: /\S+/, inputErrorMessage: "请填写原因" }); submitting.value = true; await rejectRefund(route.params.id, result.value); ElMessage.success("已拒绝退款申请"); await load(); } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error)); } finally { submitting.value = false; } }
async function finishRefund() { try { await ElMessageBox.confirm("仅在运营人员已通过第三方渠道实际退回订单金额后确认。确认后订单终止，不能再发货或确认收货。", "确认已退款", { type: "warning", confirmButtonText: "确认已退款" }); submitting.value = true; await confirmRefunded(route.params.id, "已通过第三方渠道完成实际退款"); ElMessage.success("订单已退款"); await load(); } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error)); } finally { submitting.value = false; } }
async function ship() { if (!shipping.company.trim() || !shipping.trackingNo.trim()) return ElMessage.warning("请填写物流公司和物流单号"); submitting.value = true; try { await shipOrder({ orderId: route.params.id, company: shipping.company.trim(), trackingNo: shipping.trackingNo.trim() }); ElMessage.success("发货成功"); Object.assign(shipping, { company: "", trackingNo: "" }); await load(); } catch (error) { ElMessage.error(friendlyError(error)); } finally { submitting.value = false; } }
async function retryRewards() { try { await ElMessageBox.confirm("将使用订单已冻结的规则版本重试缺失的业绩与奖励处理，已存在的记录不会重复生成。", "奖励补偿", { type: "warning", confirmButtonText: "确认重试", cancelButtonText: "取消" }); submitting.value = true; const result = await retryIncompleteOrderRewards(route.params.id); ElMessage.success(result.inProgress ? "奖励正在处理中，请稍后刷新" : "奖励处理已完成"); await load(); } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(friendlyError(error, "奖励补偿失败，请核对后重试")); } finally { submitting.value = false; } }
onMounted(load);
</script>

<template>
  <section class="page-shell" v-loading="loading">
    <PageHeader title="订单详情" :description="detail ? `订单号：${detail.order.orderNo}` : '正在加载订单信息'"><template #actions><el-button @click="router.back()">返回订单列表</el-button></template></PageHeader>
    <template v-if="detail">
      <div v-if="detail.order.status === 'RECEIVED' && (!detail.order.rewardProcessing || detail.order.rewardProcessing.status !== 'COMPLETED')" class="section-card"><el-alert title="奖励处理异常 / 待补偿" description="订单已完成，但奖励处理尚未完整结束。请使用安全补偿重试。" type="warning" :closable="false" show-icon /><el-button type="warning" :loading="submitting" style="margin-top:16px" @click="retryRewards">重试奖励处理</el-button></div>
      <div class="detail-grid">
        <div>
          <div class="section-card"><div class="section-title"><h2>订单信息</h2><OrderStatusTag :status="detail.order.status" /></div><el-descriptions :column="2" border><el-descriptions-item label="订单编号">{{ detail.order.orderNo }}</el-descriptions-item><el-descriptions-item label="创建时间">{{ formatDate(detail.order.createdAt) }}</el-descriptions-item><el-descriptions-item v-if="detail.order.paidAt" label="支付时间">{{ formatDate(detail.order.paidAt) }}</el-descriptions-item><el-descriptions-item v-if="detail.order.shippedAt" label="发货时间">{{ formatDate(detail.order.shippedAt) }}</el-descriptions-item><el-descriptions-item v-if="detail.order.receivedAt" label="完成时间">{{ formatDate(detail.order.receivedAt) }}</el-descriptions-item><el-descriptions-item v-if="detail.order.closedAt" label="关闭时间">{{ formatDate(detail.order.closedAt) }}</el-descriptions-item></el-descriptions></div>
          <div class="section-card"><div class="section-title"><h2>商品信息</h2><span>{{ detail.order.totalQuantity }} 件</span></div><el-table :data="detail.order.items" border><el-table-column prop="name" label="商品" min-width="180" /><el-table-column prop="quantity" label="数量" width="80" /><el-table-column label="单价" width="120"><template #default="{ row }">¥{{ fenToYuan(row.priceFen) }}</template></el-table-column><el-table-column label="小计" width="120"><template #default="{ row }"><span class="money">¥{{ fenToYuan(row.subtotalFen) }}</span></template></el-table-column></el-table></div>
        </div>
        <div>
          <div class="section-card"><div class="section-title"><h2>收货信息</h2></div><el-descriptions :column="1"><el-descriptions-item label="收货人">{{ detail.order.addressSnapshot.receiverName }}</el-descriptions-item><el-descriptions-item label="手机号">{{ detail.order.addressSnapshot.phone }}</el-descriptions-item><el-descriptions-item label="收货地址">{{ [detail.order.addressSnapshot.province, detail.order.addressSnapshot.city, detail.order.addressSnapshot.district, detail.order.addressSnapshot.detailAddress].filter(Boolean).join(' ') }}</el-descriptions-item></el-descriptions></div>
          <div class="section-card"><div class="section-title"><h2>金额信息</h2></div><div class="amount-list"><div><span>商品金额</span><b>¥{{ fenToYuan(detail.order.goodsAmountFen) }}</b></div><div><span>运费</span><span>{{ detail.order.freightFen ? `¥${fenToYuan(detail.order.freightFen)}` : '免运费' }}</span></div><div class="amount-total"><span>应付金额</span><b>¥{{ fenToYuan(detail.order.payAmountFen) }}</b></div></div></div>
          <div v-if="detail.order.shippingInfo && detail.order.status === 'SHIPPED'" class="section-card"><div class="section-title"><h2>物流信息</h2></div><el-descriptions :column="1"><el-descriptions-item label="物流公司">{{ detail.order.shippingInfo.company }}</el-descriptions-item><el-descriptions-item label="物流单号">{{ detail.order.shippingInfo.trackingNo }}</el-descriptions-item></el-descriptions></div>
          <div v-if="detail.order.paymentDeclaration" class="section-card"><div class="section-title"><h2>付款申报</h2></div><el-descriptions :column="1"><el-descriptions-item label="付款人">{{ detail.order.paymentDeclaration.payerName }}</el-descriptions-item><el-descriptions-item label="申报付款时间">{{ formatDate(detail.order.paymentDeclaration.paymentTime) }}</el-descriptions-item><el-descriptions-item label="应付金额">¥{{ fenToYuan(detail.order.paymentDeclaration.amountFen) }}</el-descriptions-item><el-descriptions-item label="付款凭证">{{ detail.order.paymentDeclaration.proofImage ? '已提交' : '未提交' }}</el-descriptions-item></el-descriptions></div>
          <div v-if="detail.order.status === 'PAYMENT_REVIEW'" class="section-card"><div class="section-title"><h2>付款核验</h2><span>请在第三方平台核对交易单号和应付金额</span></div><el-descriptions :column="1" border class="payment-review-info"><el-descriptions-item label="第三方交易单号">{{ detail.order.paymentDeclaration && detail.order.paymentDeclaration.thirdPartyTransactionNo }}</el-descriptions-item><el-descriptions-item label="付款人">{{ detail.order.paymentDeclaration && detail.order.paymentDeclaration.payerName }}</el-descriptions-item><el-descriptions-item label="申报金额">¥{{ fenToYuan(detail.order.paymentDeclaration && detail.order.paymentDeclaration.amountFen) }}</el-descriptions-item><el-descriptions-item label="订单应付金额">¥{{ fenToYuan(detail.order.payAmountFen) }}</el-descriptions-item></el-descriptions><el-button type="primary" :loading="submitting" @click="confirmIncomingPayment">确认到账</el-button><el-button :disabled="submitting" @click="returnPaymentDeclaration">退回待付款</el-button></div>
          <div v-if="detail.order.status === 'REFUND_REVIEW'" class="section-card"><div class="section-title"><h2>退款审核</h2><span>退款金额 ¥{{ fenToYuan(detail.order.refundRequest.amountFen) }}</span></div><p>{{ detail.order.refundRequest.reason }}</p><el-button type="warning" :loading="submitting" @click="approveRefundRequest">审核通过</el-button><el-button :disabled="submitting" @click="rejectRefundRequest">拒绝退款</el-button></div>
          <div v-if="detail.order.status === 'REFUND_PENDING'" class="section-card"><el-alert title="请先在第三方渠道完成实际退款，再确认订单已退款。" type="warning" :closable="false" /><el-button type="danger" :loading="submitting" style="margin-top:16px" @click="finishRefund">确认已退款</el-button></div>
          <div v-if="detail.order.status === 'PAID'" class="section-card"><div class="section-title"><h2>发货操作</h2><span>填写后订单变为待收货</span></div><el-form label-position="top"><el-form-item label="物流公司 *"><el-input v-model="shipping.company" placeholder="请输入物流公司" /></el-form-item><el-form-item label="物流单号 *"><el-input v-model="shipping.trackingNo" placeholder="请输入物流单号" /></el-form-item><el-button type="primary" :loading="submitting" @click="ship">确认发货</el-button></el-form></div>
        </div>
      </div>
    </template>
    <el-empty v-else-if="!loading" description="订单不存在或无法访问" />
  </section>
</template>

<style scoped>
.amount-list { display: grid; gap: 14px; }
.amount-list > div { align-items: center; color: var(--ui-text-secondary); display: flex; justify-content: space-between; }
.amount-total { border-top: 1px solid var(--ui-border); color: var(--ui-text) !important; font-size: 16px; margin-top: 4px; padding-top: 16px; }
.amount-total b { color: var(--ui-brand-dark); font-size: 20px; }
</style>
