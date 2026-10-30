<script setup>
import { onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import PageHeader from "../components/PageHeader.vue";
import EmptyState from "../components/EmptyState.vue";
import { createCategory, listCategories, setCategoryEnabled, updateCategory } from "../services/category";
import { friendlyError } from "../utils/errors";

const rows = ref([]);
const loading = ref(false);
const dialog = ref(false);
const saving = ref(false);
const editId = ref("");
const form = reactive({ name: "", code: "", sort: 0, enabled: true });

async function load() { loading.value = true; try { rows.value = (await listCategories({ page: 1, pageSize: 100 })).list || []; } catch (error) { ElMessage.error(friendlyError(error, "分类加载失败，请稍后重试")); } finally { loading.value = false; } }
function openCreate() { editId.value = ""; Object.assign(form, { name: "", code: "", sort: 0, enabled: true }); dialog.value = true; }
function openEdit(row) { editId.value = row._id; Object.assign(form, { name: row.name, code: row.code, sort: row.sort || 0, enabled: row.enabled !== false }); dialog.value = true; }
async function save() { const code = form.code.trim().toLowerCase(); if (!form.name.trim()) return ElMessage.warning("请输入分类名称"); if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(code)) return ElMessage.warning("请输入正确的系统编码，仅支持小写英文、数字和短横线"); if (!Number.isInteger(Number(form.sort))) return ElMessage.warning("排序必须是整数"); saving.value = true; try { const payload = { name: form.name.trim(), code, sort: Number(form.sort), enabled: form.enabled }; if (editId.value) await updateCategory(editId.value, payload); else await createCategory(payload); dialog.value = false; ElMessage.success(editId.value ? "分类保存成功" : "分类已创建"); await load(); } catch (error) { ElMessage.error(friendlyError(error, "保存失败，请稍后重试")); } finally { saving.value = false; } }
async function toggle(row) { const next = !row.enabled; if (!next) { try { await ElMessageBox.confirm("停用分类不会删除其下商品，但消费者端将不再显示该分类。确定继续吗？", "停用分类", { type: "warning", confirmButtonText: "确认停用", cancelButtonText: "取消" }); } catch (error) { return; } } try { await setCategoryEnabled(row._id, next); ElMessage.success(next ? "分类已启用" : "分类已停用"); await load(); } catch (error) { ElMessage.error(friendlyError(error)); await load(); } }
onMounted(load);
</script>

<template>
  <section class="page-shell">
    <PageHeader title="分类管理" description="维护商城分类。排序数字越大越靠前，停用分类不会删除商品。"><template #actions><el-button type="primary" @click="openCreate">新增分类</el-button></template></PageHeader>
    <div class="section-card" v-loading="loading">
      <el-table v-if="rows.length" :data="rows" row-key="_id" border>
        <el-table-column prop="name" label="分类名称" min-width="180" />
        <el-table-column label="系统编码" min-width="180"><template #header><span>系统编码</span><el-tooltip content="用于系统内部识别，创建后不建议频繁修改。" placement="top"><el-icon style="margin-left:4px;vertical-align:-2px"><QuestionFilled /></el-icon></el-tooltip></template><template #default="{ row }"><code>{{ row.code }}</code></template></el-table-column>
        <el-table-column prop="sort" label="排序" width="110"><template #header><span>排序</span><el-tooltip content="数字越大越靠前。" placement="top"><el-icon style="margin-left:4px;vertical-align:-2px"><QuestionFilled /></el-icon></el-tooltip></template></el-table-column>
        <el-table-column label="状态" width="120"><template #default="{ row }"><el-tag :type="row.enabled ? 'success' : 'info'">{{ row.enabled ? "已启用" : "已停用" }}</el-tag></template></el-table-column>
        <el-table-column label="操作" width="190" fixed="right"><template #default="{ row }"><el-button link type="primary" @click="openEdit(row)">编辑</el-button><el-button link :type="row.enabled ? 'danger' : 'primary'" @click="toggle(row)">{{ row.enabled ? "停用" : "启用" }}</el-button></template></el-table-column>
      </el-table>
      <EmptyState v-else title="暂无分类" description="先新增一个分类，再为商品选择归属分类。" />
    </div>
    <el-dialog v-model="dialog" :title="editId ? '编辑分类' : '新增分类'" width="480px"><el-form label-position="top"><el-form-item label="分类名称 *"><el-input v-model="form.name" maxlength="50" placeholder="例如：护肤" /></el-form-item><el-form-item label="系统编码 *"><el-input v-model="form.code" maxlength="50" placeholder="例如：skincare" /><div class="upload-tip">仅支持小写英文、数字和短横线。</div></el-form-item><el-form-item label="排序"><el-input-number v-model="form.sort" :precision="0" controls-position="right" /><div class="upload-tip">数字越大越靠前。</div></el-form-item><el-form-item label="状态"><el-switch v-model="form.enabled" active-text="启用" inactive-text="停用" /></el-form-item></el-form><template #footer><el-button @click="dialog=false">取消</el-button><el-button type="primary" :loading="saving" @click="save">保存</el-button></template></el-dialog>
  </section>
</template>
