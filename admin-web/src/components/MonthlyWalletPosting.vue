<script setup>
import { ref, watch } from "vue";
import { ElMessageBox } from "element-plus";
import { prepareNationalSources, previewMonthlyWalletSettlement, postMonthlyWalletSettlement } from "../services/reward";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";
import { fenToYuan } from "../utils/money";

const props = defineProps({ month: String });
const kind = ref("PEER"), result = ref(null), loading = ref(false), error = ref("");
let revision = 0;
watch([() => props.month, kind], () => { revision++; result.value = null; error.value = ""; loading.value = false; });
async function load(post = false) {
  if (!props.month || loading.value) return;
  const version = ++revision, month = props.month, type = kind.value;
  loading.value = true;
  error.value = "";
  try {
    if (post) {
      await ElMessageBox.confirm(`确认按已核对的 ${month} 月结结果入账，总额 ¥${fenToYuan(result.value.totalFen)}？`, "正式钱包入账", { type: "warning" });
      if (version !== revision) return;
    }
    if (!post && type === "NATIONAL") await prepareNationalSources(month, () => version === revision);
    if (version !== revision) return;
    let summary = post ? await postMonthlyWalletSettlement(month, type, result.value.digest) : await previewMonthlyWalletSettlement(month, type);
    while (post && version === revision && summary.status === "POSTING") {
      const next = await postMonthlyWalletSettlement(month, type, summary.digest);
      if (next.postedCount <= summary.postedCount && next.status !== "COMPLETE") throw new Error("月结进度未推进，请重新核对");
      summary = next;
    }
    if (version === revision) result.value = summary;
  } catch (e) {
    if (version === revision && e !== "cancel" && e !== "close") {
      error.value = friendlyError(e, "月度来源尚未核齐或入账中断，请刷新核对");
      result.value = null;
    }
  } finally { if (version === revision) loading.value = false; }
}
</script>
<template>
  <section class="section-card">
    <h2>月度钱包入账</h2>
    <el-select v-model="kind" style="width:165px"><el-option label="PEER 平级奖" value="PEER"/><el-option label="全国双池" value="NATIONAL"/></el-select>
    <el-button :disabled="!month" :loading="loading" @click="load()">核对月结明细</el-button>
    <el-button v-if="result?.enabled && result.status !== 'COMPLETE'" :disabled="loading" type="primary" @click="load(true)">确认入账</el-button>
    <el-alert v-if="error" :title="error" type="error" :closable="false"/>
    <template v-if="result">
      <template v-if="result.status === 'RECONCILIATION_REQUIRED'">
        <p>本月来源待核对，已入账 ¥{{ fenToYuan(result.postedFen) }}。以下来源需核清后才能结算。</p>
        <el-table :data="result.issues" max-height="320">
          <el-table-column prop="sourceId" label="待核对来源" min-width="190"/>
          <el-table-column prop="code" label="核对原因" min-width="210"/>
          <el-table-column label="订单"><template #default="{row}"><router-link v-if="row.orderId" :to="'/orders/'+encodeURIComponent(row.orderId)">原始订单</router-link></template></el-table-column>
        </el-table>
      </template>
      <p v-else>{{ result.month }} · {{ { PREVIEW_ONLY:'待确认', POSTING:'入账中', COMPLETE:'已完成' }[result.status] }} · 已入账 ¥{{ fenToYuan(result.postedFen) }} / ¥{{ fenToYuan(result.totalFen) }}</p>
      <p v-if="result.pools">合格订单 {{ result.pools.orderCount }} 笔，参与会员 {{ result.pools.participantCount }} 人。A 池 ¥{{ fenToYuan(result.pools.poolAFen) }}，未分配 ¥{{ fenToYuan(result.pools.unallocatedAFen) }}；B 池 ¥{{ fenToYuan(result.pools.poolBFen) }}，未分配 ¥{{ fenToYuan(result.pools.unallocatedBFen) }}。</p>
      <p v-if="result.approvedBy">审核人编号 {{ result.approvedBy.slice(0, 12) }} · 审核时间 {{ formatDate(result.approvedAt) }}<span v-if="result.completedAt"> · 入账完成 {{ formatDate(result.completedAt) }}</span></p>
      <el-table v-if="result.status !== 'RECONCILIATION_REQUIRED'" :data="result.rows" border max-height="420" empty-text="该月无分配明细">
        <el-table-column prop="memberId" label="受益会员" min-width="160"/>
        <el-table-column v-if="kind === 'PEER'" prop="subordinateMemberId" label="直属来源会员" min-width="150"/>
        <el-table-column v-if="kind === 'PEER'" label="TEAM 基数 / 比例"><template #default="{row}">¥{{ fenToYuan(row.baseFen) }} / {{ row.rateBps / 100 }}%</template></el-table-column>
        <el-table-column v-if="kind === 'PEER'" label="来源"><template #default="{row}"><router-link :to="'/orders/'+encodeURIComponent(row.orderEventId.slice('ORDER_RECEIVED:'.length))">原始订单</router-link></template></el-table-column>
        <el-table-column v-if="kind === 'NATIONAL'" label="A 池 / B 池"><template #default="{row}">¥{{ fenToYuan(row.poolAFen) }} / ¥{{ fenToYuan(row.poolBFen) }}</template></el-table-column>
        <el-table-column label="金额"><template #default="{row}">¥{{ fenToYuan(row.amountFen) }}</template></el-table-column>
        <el-table-column label="入账状态"><template #default="scope">{{ scope.$index < result.postedCount ? '已处理' : '待入账' }}</template></el-table-column>
      </el-table>
    </template>
  </section>
</template>
