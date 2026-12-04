import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { assertAdminProductionConfig } from './src/config/environment-policy.js'

const root = fileURLToPath(new URL('.', import.meta.url))

function testToolsEntryPlugin(mode) {
  const virtualId = 'virtual:test-tools-entry'
  const resolvedId = `\0${virtualId}`
  return {
    name: 'test-tools-entry',
    enforce: 'pre',
    resolveId(id) { return id === virtualId ? resolvedId : null },
    load(id) {
      if (id !== resolvedId) return null
      if (mode === 'production') return 'export const testToolRoutes = []; export const testToolsMenuItem = null;'
      return 'export { testToolRoutes, testToolsMenuItem } from "/src/config/test-tools-entry.development.js";'
    },
  }
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, root, 'VITE_')
  assertAdminProductionConfig({
    mode,
    isBuild: command === "build",
    appEnv: env.VITE_APP_ENV,
    configuredEnvId: env.VITE_CLOUDBASE_ENV_ID,
    publishableKey: env.VITE_CLOUDBASE_PUBLISHABLE_KEY,
    formalRelease: env.VITE_V3_FORMAL_ADMIN_RELEASE
  })
  return {
    plugins: [testToolsEntryPlugin(mode), vue()],
    base: '/',
    build: mode === 'production' ? { outDir: 'dist-production', emptyOutDir: true } : undefined,
  }
})

