<script setup>
import { adminEnvironment } from "./config/environment";
</script>

<template>
  <main v-if="!adminEnvironment.valid" class="environment-blocker">
    <section>
      <span>环境安全保护</span>
      <h1>测试 CloudBase 环境尚未配置</h1>
      <p>开发后台已停止连接云端，不会自动回退生产环境。</p>
      <code>{{ adminEnvironment.errorCode }}</code>
    </section>
  </main>
  <router-view v-else />
</template>

<style scoped>
.environment-blocker{display:grid;min-height:100vh;place-items:center;padding:32px;background:#f4f6f8;color:#1f2937}.environment-blocker section{width:min(560px,100%);padding:36px;border:1px solid #f0c8c8;border-radius:8px;background:#fff;box-shadow:0 16px 40px rgba(31,41,55,.08)}.environment-blocker span{color:#b42318;font-size:13px;font-weight:700}.environment-blocker h1{margin:12px 0;font-size:26px}.environment-blocker p{margin:0 0 20px;color:#667085}.environment-blocker code{display:block;padding:12px;border-radius:6px;background:#fff3f2;color:#b42318}
</style>
