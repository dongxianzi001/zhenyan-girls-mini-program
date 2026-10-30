<script setup>
import { computed } from "vue";
import { getOrderStatus } from "../utils/status";
const props = defineProps({ status: { type: String, default: "" } });
const state = computed(() => getOrderStatus(props.status));
</script>

<template><el-tag :type="state.type" effect="light">{{ state.label }}</el-tag></template>
