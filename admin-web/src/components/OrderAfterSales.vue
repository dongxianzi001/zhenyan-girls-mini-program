<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { addAfterSalesNote, listAfterSalesNotes } from "../services/order";
import { formatDate } from "../utils/date";
import { friendlyError } from "../utils/errors";

const props = defineProps({ orderId: { type: String, required: true }, formal: Boolean });
const page = ref(1);
const total = ref(0);
const rows = ref([]);
const loading = ref(false);
const saving = ref(false);
const errorText = ref("");
const note = ref("");
const retryPending = ref(false);
let requestId = "";
let active = true;
let revision = 0;

async function load() {
  const current = ++revision;
  loading.value = true;
  errorText.value = "";
  try {
    const result = await listAfterSalesNotes(props.orderId, page.value);
    if (result.formal !== props.formal) throw new Error("售后记录环境不匹配");
    if (active && current === revision) { rows.value = result.list; total.value = result.total; }
  } catch (error) {
    if (active && current === revision) errorText.value = friendlyError(error, "售后记录读取失败");
  } finally {
    if (active && current === revision) loading.value = false;
  }
}

async function save() {
  const message = note.value.trim();
  if (saving.value || !message) return;
  requestId ||= globalThis.crypto.randomUUID();
  saving.value = true;
  try {
    const result = await addAfterSalesNote(props.orderId, message, requestId);
    if (result.formal !== props.formal || result.saved !== true) throw new Error("售后保存结果待核对");
    if (!active) return;
    note.value = "";
    requestId = "";
    retryPending.value = false;
    page.value = 1;
    ElMessage.success("售后记录已保存");
    await load();
  } catch (error) {
    if (!active) return;
    retryPending.value = !error?.functionName || error.code === "INTERNAL_ERROR" || error.code === "TRANSACTION_BUSY";
    if (!retryPending.value) requestId = "";
    ElMessage.error(retryPending.value ? "提交结果待核对，请用原内容重试" : friendlyError(error, "售后记录保存失败"));
  } finally {
    saving.value = false;
  }
}

onMounted(load);
onBeforeUnmount(() => { active = false; });
</script>

<template>
  <div class="section-card" v-loading="loading">
    <div class="section-title"><h2>售后处理记录</h2></div>
    <p>登记线下联系、物流异常及处理结果。记录仅供运营追溯。</p>
    <el-alert v-if="errorText" :title="errorText" type="error" :closable="false"><el-button link @click="load">重试</el-button></el-alert>
    <el-table v-else-if="rows.length" :data="rows" row-key="_id">
      <el-table-column prop="note" label="处理说明" min-width="180" />
      <el-table-column prop="operatorIdMasked" label="操作人编号" width="130" />
      <el-table-column label="登记时间" width="165"><template #default="{ row }">{{ formatDate(row.createdAt) }}</template></el-table-column>
    </el-table>
    <p v-else-if="!loading">暂无售后记录</p>
    <el-pagination v-if="!errorText && total > 10" v-model:current-page="page" :total="total" :page-size="10" layout="prev, pager, next" @current-change="load" />
    <el-input v-model="note" type="textarea" :rows="2" maxlength="500" show-word-limit :disabled="saving || retryPending"
      placeholder="记录处理情况，请勿填写银行卡号等敏感资料" />
    <el-button style="margin-top:12px" type="primary" :loading="saving" :disabled="!note.trim()" @click="save">{{ retryPending ? '重试提交' : '添加记录' }}</el-button>
  </div>
</template>
