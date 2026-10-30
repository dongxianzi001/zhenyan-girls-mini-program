<script setup>
defineProps({ title: { type: String, default: "暂无数据" }, description: { type: String, default: "" } });
</script>

<template>
  <div class="empty-page"><el-empty :description="title"><template v-if="description" #default><p class="muted">{{ description }}</p></template></el-empty></div>
</template>
